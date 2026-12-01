/**
 * Escenarios de la demo, en el orden de la presentación: primero los flujos funcionales (vista de
 * escenarios +1) y luego cada ASR. Cada uno narra lo que pasa en la terminal y en las ventanas.
 */
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Mailpit } from "./mailpit.js";
import { GUION, cueLabel, sceneNumber } from "./guion.js";
import { run } from "./shell.js";
import type { Actor, Stage } from "./stage.js";
import {
  checkoutAndPay,
  continueToCart,
  emptyCart,
  field,
  logIn,
  openSeatMap,
  pickSeatByTitle,
  pickSeats,
  seatIsFree,
  signUp,
  waitForTickets,
} from "./flows.js";

export interface DemoConfig {
  repoRoot: string;
  adminEmail: string;
  adminPassword: string;
  /** Evento numerado sin fila (compras, rechazo, sobreventa, puerta). */
  seatedEvent: string;
  seatedEventTitle: string;
  /** Evento con fila virtual (escena de la fila). */
  queueEvent: string;
  queueEventTitle: string;
  /** Evento que usa el simulador de carga. */
  loadEvent: string;
  bots: number;
  slots: number;
  ramp: number;
  failover: string;
}

interface Buyer {
  name: string;
  email: string;
  password: string;
}

/** Estado compartido entre escenas (cuentas creadas, orden comprada, entradas). */
export class DemoContext {
  readonly runId = randomBytes(3).toString("hex");
  buyerA?: Buyer;
  buyerB?: Buyer;
  adminLoggedIn = false;
  approvedOrder?: string;
  tickets: string[] = [];
  /** Orden con entradas ya validadas en puerta (no reembolsable). */
  checkedInOrder?: string;
  /** Orden confirmada y sin usar, para la escena del reembolso. */
  refundableOrder?: string;
  readonly results: { scene: string; ok: boolean; note: string }[] = [];

  constructor(
    readonly stage: Stage,
    readonly mail: Mailpit,
    readonly config: DemoConfig,
  ) {}

  private get accountsFile(): string {
    return join(this.config.repoRoot, "tools/demo/.data/accounts.json");
  }

  /**
   * Registra una cuenta nueva desde la web. Si el gateway frena el registro (5 por IP cada 10 min,
   * al repetir la demo seguido), inicia sesión con la cuenta de la corrida anterior y lo explica.
   */
  async register(
    actor: Actor,
    label: "a" | "b",
    domain: "acceptme.com" | "rejectme.com",
    name: string,
  ): Promise<{ buyer: Buyer; created: boolean }> {
    const buyer = {
      name,
      email: `demo-${this.runId}-${label}@${domain}`,
      password: `demo-password-${this.runId}`,
    };
    const saved = await readFile(this.accountsFile, "utf8")
      .then((text) => JSON.parse(text) as Record<string, Buyer>)
      .catch(() => ({}) as Record<string, Buyer>);
    if ((await signUp(this.stage, actor, buyer)) === "created") {
      saved[label] = buyer;
      await mkdir(dirname(this.accountsFile), { recursive: true });
      await writeFile(this.accountsFile, JSON.stringify(saved, null, 2));
      return { buyer, created: true };
    }
    const previous = saved[label];
    await this.stage.say(
      actor,
      "Límite del gateway: 5 registros por IP cada 10 min. Se usa la cuenta de la corrida anterior",
    );
    await this.stage.pause(3);
    if (!previous) {
      throw new Error("Registro frenado por el límite de 5 por IP cada 10 min: espera y repite");
    }
    await logIn(this.stage, actor, previous.email, previous.password, /\/mi-cuenta/);
    return { buyer: previous, created: false };
  }

  async a(): Promise<Actor> {
    return this.stage.actor("Comprador A");
  }
  async b(): Promise<Actor> {
    return this.stage.actor("Comprador B");
  }
  async admin(): Promise<Actor> {
    const actor = await this.stage.actor("Admin");
    if (!this.adminLoggedIn) {
      await logIn(this.stage, actor, this.config.adminEmail, this.config.adminPassword, /\/admin/);
      this.adminLoggedIn = true;
    }
    return actor;
  }
  async inbox(): Promise<Actor> {
    return this.stage.actor("Correo");
  }

  /** Punto del guion `scene.cue` (ver guion.ts): narra y espera según el modo. */
  async cue(scene: string, cue: string, minSeconds = 3): Promise<void> {
    await this.stage.cue(GUION[scene]?.cues[cue], minSeconds, cueLabel(scene, cue));
  }

  /** Muestra en la ventana de correo el último mensaje que coincida. */
  async showMail(to: string, subject: RegExp): Promise<string> {
    const message = await this.mail.waitFor(to, subject);
    const inbox = await this.inbox();
    await inbox.page.goto(this.mail.viewUrl(message.ID));
    await this.stage.say(inbox, `Llegó: "${message.Subject}"`);
    return message.ID;
  }
}

export interface Scene {
  id: string;
  title: string;
  detail: string;
  needs?: string[];
  run(ctx: DemoContext): Promise<string>;
}

export const scenes: Scene[] = [
  {
    id: "catalogo",
    title: "Catálogo y tienda (RF03 · RF04 · RF05 · RF14)",
    detail: "Lecturas públicas servidas por catalog con caché en Redis (ADR-02).",
    async run(ctx) {
      const { stage } = ctx;
      const a = await ctx.a();
      await stage.arrange(a);
      await a.page.goto(stage.url("/"));
      await stage.say(a, "Portada con los eventos destacados");
      await stage.pause(2);
      await a.page.goto(stage.url("/eventos"));
      await stage.say(a, "Cartelera completa, filtrable por categoría");
      await ctx.cue("catalogo", "portada");
      await a.page.goto(stage.url(`/evento/${ctx.config.seatedEvent}`));
      await stage.say(a, "Ficha del evento: fechas, precios y disponibilidad");
      await a.page.getByText("Fechas y precios").first().scrollIntoViewIfNeeded();
      await ctx.cue("catalogo", "ficha");
      await a.page.goto(stage.url("/tienda"));
      await stage.say(a, "Tienda: productos que se venden con el mismo carro (ItemVendible)");
      await ctx.cue("catalogo", "tienda");
      return "Catálogo, ficha y tienda cargados";
    },
  },
  {
    id: "registro",
    title: "Registro, verificación de email y sesión (RF01 · RF02)",
    detail: "identity: Argon2id, JWT EdDSA y refresh rotativo; el correo lo envía notifications.",
    async run(ctx) {
      const { stage } = ctx;
      const a = await ctx.a();
      const inbox = await ctx.inbox();
      await stage.arrange(a, inbox);
      const { buyer, created } = await ctx.register(a, "a", "acceptme.com", "Ana Demo");
      ctx.buyerA = buyer;
      if (!created) return `Registro frenado por el límite; sesión con ${buyer.email}`;
      await stage.say(a, "Cuenta creada y sesión iniciada");
      await ctx.cue("registro", "cuenta", 1.5);
      const id = await ctx.showMail(ctx.buyerA.email, /verific|confirm/i);
      await ctx.cue("registro", "correo");
      const link = await ctx.mail.link(id, "verificar-email");
      await a.page.goto(link);
      await stage.say(a, "Abre el enlace del correo: email verificado");
      await ctx.cue("registro", "verificado");
      return `Cuenta ${ctx.buyerA.email} creada y verificada`;
    },
  },
  {
    id: "compra",
    title: "Compra aprobada de punta a punta (RF06–RF12)",
    detail:
      "inventory reserva 10 min (ADR-03) → orders → payments → webpay-mock aprueba @acceptme.com → tickets emite el QR.",
    needs: ["registro"],
    async run(ctx) {
      const { stage } = ctx;
      const a = await ctx.a();
      const inbox = await ctx.inbox();
      const buyer = ctx.buyerA!;
      await stage.arrange(a);
      await emptyCart(stage, a);
      await openSeatMap(stage, a, ctx.config.seatedEvent);
      await stage.say(a, "Elige dos butacas en el mapa");
      const seats = await pickSeats(a, 2);
      await stage.say(a, `Marcó ${seats.join(" y ")}`);
      await ctx.cue("compra", "butacas", 2);
      await continueToCart(a);
      await stage.say(a, "Reservadas por 10 minutos");
      const code = await checkoutAndPay(stage, a, buyer, () => ctx.cue("compra", "pago", 2));
      await stage.say(a, `Volvió del pago: orden ${code}`);
      ctx.tickets = await waitForTickets(a);
      ctx.approvedOrder = code;
      await stage.say(a, `¡Compra confirmada! Entradas con QR: ${ctx.tickets.join(", ")}`);
      await ctx.cue("compra", "confirmada");
      await stage.arrange(a, inbox);
      await ctx.showMail(buyer.email, /entrada|ticket/i);
      await ctx.cue("compra", "correo", 4);
      await a.page.goto(stage.url("/mi-cuenta"));
      await stage.say(a, "Mi cuenta: las entradas válidas con su QR");
      await ctx.cue("compra", "mi-cuenta");
      return `Orden ${code} confirmada con ${ctx.tickets.length} entradas`;
    },
  },
  {
    id: "rechazo",
    title: "Pago rechazado libera la reserva (RF09 · ASR03)",
    detail:
      "webpay-mock rechaza @rejectme.com; orders cancela la orden e inventory libera las butacas.",
    async run(ctx) {
      const { stage } = ctx;
      const b = await ctx.b();
      await stage.arrange(b);
      ctx.buyerB = (await ctx.register(b, "b", "rejectme.com", "Bruno Demo")).buyer;
      await openSeatMap(stage, b, ctx.config.seatedEvent);
      await stage.say(b, "Elige una butaca");
      const [seat] = await pickSeats(b, 1);
      await continueToCart(b);
      const code = await checkoutAndPay(stage, b, ctx.buyerB);
      await b.page.getByText("La compra no se completó").first().waitFor({ timeout: 30_000 });
      await stage.say(b, `Pago rechazado: la orden ${code} no se completó`);
      await ctx.cue("rechazo", "rechazado");
      await openSeatMap(stage, b, ctx.config.seatedEvent);
      await b.page.locator('svg[aria-label="Mapa de asientos"]').waitFor();
      const free = await seatIsFree(b, seat!);
      await stage.say(b, `La butaca ${seat} ${free ? "volvió a estar libre" : "SIGUE TOMADA"}`);
      await ctx.cue("rechazo", "liberada");
      if (!free) throw new Error(`La butaca ${seat} no se liberó tras el rechazo`);
      return `Orden ${code} rechazada y butaca liberada`;
    },
  },
  {
    id: "sobreventa",
    title: "Dos personas, la misma butaca: 0 % sobreventa (ASR03)",
    detail: "Ambos reservan a la vez; SELECT … FOR UPDATE deja pasar solo a uno (ADR-03).",
    needs: ["registro", "rechazo"],
    async run(ctx) {
      const { stage } = ctx;
      const a = await ctx.a();
      const b = await ctx.b();
      await stage.arrange(a, b);
      await emptyCart(stage, a);
      await emptyCart(stage, b);
      await openSeatMap(stage, a, ctx.config.seatedEvent);
      await openSeatMap(stage, b, ctx.config.seatedEvent);
      const [seat] = await pickSeats(a, 1, 5);
      await pickSeatByTitle(b, seat!);
      await stage.say(a, `Marcó ${seat}`);
      await stage.say(b, `Marcó la misma: ${seat}`);
      await ctx.cue("sobreventa", "misma-butaca", 2);
      await stage.say(a, "Reserva… (al mismo tiempo que B)");
      await stage.say(b, "Reserva… (al mismo tiempo que A)");
      const outcome = await Promise.all(
        [a, b].map(async (actor) => {
          await actor.page.getByRole("button", { name: "Continuar al carro" }).click();
          const won = await Promise.race([
            actor.page.waitForURL(/\/carro/, { timeout: 15_000 }).then(() => true),
            actor.page
              .getByText("fueron tomadas por otra persona")
              .waitFor({ timeout: 15_000 })
              .then(() => false),
          ]);
          return { actor, won };
        }),
      );
      const winners = outcome.filter((o) => o.won);
      for (const { actor, won } of outcome) {
        await stage.say(
          actor,
          won ? "Se quedó con la butaca" : "Rechazado: la butaca ya era de otro",
        );
      }
      await ctx.cue("sobreventa", "resultado", 4);
      for (const { actor } of winners) await emptyCart(stage, actor);
      if (winners.length !== 1) throw new Error(`Ganadores: ${winners.length} (debía ser 1)`);
      return `Solo ${winners[0]!.actor.name} obtuvo ${seat}`;
    },
  },
  {
    id: "fila",
    title: "Fila virtual (RF16 · ASR02 · ADR-06)",
    detail:
      "El admin deja 1 cupo; A entra, B espera su turno (y recargar no lo pierde). Cuando A compra, B es admitido.",
    needs: ["registro", "rechazo"],
    async run(ctx) {
      const { stage, config } = ctx;
      const admin = await ctx.admin();
      const a = await ctx.a();
      const b = await ctx.b();
      await stage.arrange(admin);
      await configureQueue(ctx, admin, 1, true);
      await ctx.cue("fila", "config", 2);
      await stage.arrange(a, b);
      await emptyCart(stage, a);
      await emptyCart(stage, b);
      await openSeatMap(stage, a, config.queueEvent);
      await a.page.getByText("Ventana de compra").first().waitFor({ timeout: 30_000 });
      await stage.say(a, "Admitido: tiene su ventana de compra");
      await ctx.cue("fila", "admitido", 2);
      await openSeatMap(stage, b, config.queueEvent);
      await b.page.getByText("Fila virtual").first().waitFor({ timeout: 30_000 });
      await stage.say(b, "En la sala de espera: posición y tiempo estimado");
      await ctx.cue("fila", "espera", 4);
      await b.page.reload();
      await b.page.getByText("Fila virtual").first().waitFor({ timeout: 30_000 });
      await stage.say(b, "Recargó la página: conserva su turno");
      await ctx.cue("fila", "recarga");
      await stage.say(a, "Compra mientras B espera");
      await pickSeats(a, 1);
      await continueToCart(a);
      ctx.refundableOrder = await checkoutAndPay(stage, a, ctx.buyerA!);
      await waitForTickets(a);
      await stage.say(a, "Compró: libera su cupo");
      await stage.say(b, "Esperando que el admisor le asigne el cupo…");
      await b.page.getByText("Ventana de compra").first().waitFor({ timeout: 60_000 });
      await stage.say(b, "¡Admitido! Ahora puede elegir butacas");
      await ctx.cue("fila", "admision", 4);
      await stage.arrange(admin);
      await configureQueue(ctx, admin, 150, false);
      return "B esperó con 1 cupo y fue admitido al terminar A";
    },
  },
  {
    id: "puerta",
    title: "Validación en puerta (RF15)",
    detail: "App scanner: check-in atómico; la segunda lectura de la misma entrada se rechaza.",
    needs: ["compra"],
    async run(ctx) {
      const { stage, config } = ctx;
      const gate = await stage.actor("Puerta");
      await stage.arrange(gate);
      const page = gate.page;
      await page.goto(stage.url("/scanner/"));
      await stage.say(gate, "Personal de acceso inicia sesión en la app de puerta");
      await page.getByLabel("Email").fill(config.adminEmail);
      await page.getByLabel("Contraseña").fill(config.adminPassword);
      await page.getByRole("button", { name: "Ingresar" }).click();
      await page.getByLabel("Evento").waitFor();
      await page.getByLabel("Evento").selectOption({ label: config.seatedEventTitle });
      await page.getByLabel("Función").locator("option").first().waitFor({ state: "attached" });
      const ticket = ctx.tickets[0]!;
      const input = page.getByPlaceholder(/Código impreso/);
      await stage.say(gate, `Lee la entrada ${ticket}`);
      await input.fill(ticket);
      await page.getByRole("button", { name: "Validar" }).click();
      await page.getByRole("heading", { name: "Adelante" }).waitFor();
      await stage.say(gate, "Primera lectura: ADELANTE");
      await ctx.cue("puerta", "adelante");
      await stage.say(gate, "Alguien intenta entrar con la misma entrada");
      await input.fill(ticket);
      await page.getByRole("button", { name: "Validar" }).click();
      await page.getByRole("heading", { name: "Entrada ya usada" }).waitFor();
      await stage.say(gate, "Segunda lectura: ENTRADA YA USADA");
      ctx.checkedInOrder = ctx.approvedOrder;
      await ctx.cue("puerta", "usada", 4);
      return `Entrada ${ticket}: aceptada y luego rechazada por reutilización`;
    },
  },
  {
    id: "reembolso",
    title: "Reembolso desde el panel (payments · ledger)",
    detail:
      "El admin reembolsa una orden: payments devuelve el dinero, inventory el cupo y llega el correo.",
    needs: ["compra"],
    async run(ctx) {
      const { stage, config } = ctx;
      const admin = await ctx.admin();
      const inbox = await ctx.inbox();
      const notes: string[] = [];

      // Una orden con entradas ya validadas en puerta no se reembolsa (orders responde 409).
      if (ctx.checkedInOrder) {
        await stage.arrange(admin);
        const used = ctx.checkedInOrder;
        await stage.say(admin, `Intenta reembolsar ${used}, cuyas entradas ya se usaron en puerta`);
        const row = await orderRow(ctx, admin, used);
        await row.getByText("Reembolsar").click();
        await admin.page.getByText("entradas ya validadas en puerta").waitFor({ timeout: 15_000 });
        await stage.say(admin, "Rechazado: la orden tiene entradas ya validadas en puerta");
        await ctx.cue("reembolso", "rechazo-usada", 4);
        notes.push(`${used} rechazado (entradas usadas)`);
      }

      // Una orden sin usar: si la escena de la fila no dejó una, se compra una entrada ahora.
      if (!ctx.refundableOrder) {
        const a = await ctx.a();
        await stage.arrange(a);
        await stage.say(a, "Compra una entrada más para reembolsarla");
        await emptyCart(stage, a);
        await openSeatMap(stage, a, config.seatedEvent);
        await pickSeats(a, 1);
        await continueToCart(a);
        ctx.refundableOrder = await checkoutAndPay(stage, a, ctx.buyerA!);
        await waitForTickets(a);
      }
      const code = ctx.refundableOrder;
      await stage.arrange(admin, inbox);
      await stage.say(admin, `Reembolsa la orden ${code}`);
      const row = await orderRow(ctx, admin, code);
      await row.getByText("Reembolsar").click();
      const deadline = Date.now() + 45_000;
      while (
        !(await row
          .getByText("Reembolsada")
          .isVisible()
          .catch(() => false))
      ) {
        if (Date.now() > deadline) throw new Error(`La orden ${code} no llegó a Reembolsada`);
        await admin.page.waitForTimeout(2000);
        await admin.page.reload();
        await row.scrollIntoViewIfNeeded().catch(() => undefined);
      }
      await stage.say(admin, `Orden ${code}: Reembolsada (el adquirente confirmó)`);
      await ctx.cue("reembolso", "reembolsada", 2);
      await ctx.showMail(ctx.buyerA!.email, /reembols/i);
      await ctx.cue("reembolso", "correo", 3);
      notes.push(`${code} reembolsada con correo`);
      return notes.join(" · ");
    },
  },
  {
    id: "seguridad",
    title: "Seguridad en capas (ASR04 · ADR-04)",
    detail: "Control de acceso por rol, TLS 1.3 en el borde y contraseñas con Argon2id.",
    needs: ["rechazo"],
    async run(ctx) {
      const { stage, config } = ctx;
      const b = await ctx.b();
      await stage.arrange(b);
      await b.page.goto(stage.url("/admin"));
      await stage.say(b, "Un comprador intenta entrar al panel de administración");
      await ctx.cue("seguridad", "admin-bloqueado", 4);
      stage.log("TLS en el borde (Nginx):");
      const tls = await run(
        "sh",
        [
          "-c",
          "openssl s_client -connect localhost:8443 -tls1_3 </dev/null 2>/dev/null | grep -E 'Protocol|Cipher' | head -2",
        ],
        config.repoRoot,
      );
      stage.log("Contraseñas guardadas en identity (solo el inicio del hash):");
      const hashes = await run(
        "docker",
        [
          "compose",
          "-f",
          "infra/docker-compose.yml",
          "exec",
          "-T",
          "postgres-primary",
          "psql",
          "-U",
          "postgres",
          "-d",
          "identity",
          "-c",
          "select email, left(password_hash, 31) as password_hash from users order by created_at desc limit 3;",
        ],
        config.repoRoot,
      );
      const argon = hashes.output.includes("$argon2id$");
      const tls13 = tls.output.includes("TLSv1.3");
      await stage.say(
        b,
        `TLS 1.3: ${tls13 ? "sí" : "no verificado"} · hashes Argon2id: ${argon ? "sí" : "no verificado"}`,
      );
      await ctx.cue("seguridad", "tls-argon");
      return `Acceso de comprador a /admin bloqueado · TLS 1.3 ${tls13 ? "OK" : "?"} · Argon2id ${argon ? "OK" : "?"}`;
    },
  },
  {
    id: "carga",
    title: `Carga en la fila: bots compitiendo (ASR02 · ASR03)`,
    detail:
      "tools/queue-simulator: bots reales hacen fila, reservan y pagan; verifica cupos, 0 sobreventas y ledger.",
    async run(ctx) {
      const { stage, config } = ctx;
      const admin = await ctx.admin();
      await stage.arrange(admin);
      await admin.page.goto(stage.url("/admin"));
      await stage.say(
        admin,
        `${config.bots} bots, ${config.slots} cupos: el panel se actualiza mientras compran`,
      );
      stage.meanwhile(String(sceneNumber("carga")));
      let done = false;
      const sim = run(
        "npm",
        [
          "run",
          "--silent",
          "simulate:queue",
          "--",
          "--event",
          config.loadEvent,
          "--bots",
          String(config.bots),
          "--slots",
          String(config.slots),
          "--ramp",
          String(config.ramp),
        ],
        config.repoRoot,
      ).finally(() => {
        done = true;
      });
      while (!done) {
        await new Promise((resolve) => setTimeout(resolve, 5000));
        if (!done) await admin.page.reload().catch(() => undefined);
      }
      const result = await sim;
      await admin.page.reload().catch(() => undefined);
      await stage.say(
        admin,
        result.code === 0
          ? "Simulación OK: cupos respetados, 0 sobreventas, ledger balanceado"
          : "La simulación reportó fallas (ver terminal)",
      );
      await ctx.cue("carga", "resultado", 4);
      if (result.code !== 0) throw new Error(`queue-simulator salió con código ${result.code}`);
      return `${config.bots} bots: verificaciones OK`;
    },
  },
  {
    id: "failover",
    title: "Failover ≤ 5 s sin perder sesión ni carro (ASR01 · ADR-01 · ADR-10)",
    detail:
      "tools/failover-test bota componentes con docker kill mientras el comprador sigue navegando.",
    needs: ["registro"],
    async run(ctx) {
      const { stage, config } = ctx;
      const a = await ctx.a();
      await stage.arrange(a);
      await a.page.goto(stage.url("/mi-cuenta"));
      await stage.say(a, `Navega mientras se botan: ${config.failover}`);
      stage.meanwhile(String(sceneNumber("failover")));
      let done = false;
      let errors = 0;
      let probes = 0;
      const test = run(
        "npm",
        ["run", "--silent", "test:failover", "--", "--scenario", config.failover],
        config.repoRoot,
      ).finally(() => {
        done = true;
      });
      while (!done) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (done) break;
        probes += 1;
        const response = await a.page.reload({ timeout: 10_000 }).catch(() => null);
        if (!response || response.status() >= 500) errors += 1;
        await stage.show(
          a,
          `Sigue navegando: ${probes} recargas, ${errors} con error (failover: ${config.failover})`,
        );
      }
      const result = await test;
      await stage.say(
        a,
        result.code === 0
          ? "Failover dentro de la meta de 5 s"
          : "La prueba de failover reportó fallas (ver terminal)",
      );
      await ctx.cue("failover", "resultado", 4);
      if (result.code !== 0) throw new Error(`failover-test salió con código ${result.code}`);
      return `${config.failover}: dentro de 5 s (${errors}/${probes} recargas con error)`;
    },
  },
];

/** Fila de una orden en /admin/ordenes (filtrada por su código). */
async function orderRow(ctx: DemoContext, admin: Actor, code: string) {
  const page = admin.page;
  await page.goto(ctx.stage.url("/admin/ordenes"));
  const row = page.locator(`xpath=//span[normalize-space(.)="${code}"]/parent::div`);
  await row.waitFor({ timeout: 15_000 });
  await row.scrollIntoViewIfNeeded();
  await ctx.stage.pause(2);
  return row;
}

/** Configura la fila del evento de la escena desde el panel (/admin/eventos). */
async function configureQueue(
  ctx: DemoContext,
  admin: Actor,
  slots: number,
  reset: boolean,
): Promise<void> {
  const { stage, config } = ctx;
  const page = admin.page;
  await page.goto(stage.url("/admin/eventos"));
  const toggle = page.locator(
    `xpath=//span[normalize-space(.)="${config.queueEventTitle}"]/ancestor::div[.//button[contains(., "Fechas y fila virtual")]][1]//button[contains(., "Fechas y fila virtual")]`,
  );
  await toggle.scrollIntoViewIfNeeded();
  await toggle.click();
  const slotsInput = field(page, "Cupos simultáneos");
  await slotsInput.scrollIntoViewIfNeeded();
  await stage.say(admin, `Fila de ${config.queueEventTitle}: ${slots} cupo(s) simultáneo(s)`);
  await field(page, "Activada").selectOption("yes");
  await slotsInput.fill(String(slots));
  await stage.pause(1.5);
  await page.getByRole("button", { name: "Guardar fila" }).click();
  await stage.pause(1.5);
  if (reset) {
    await page.getByRole("button", { name: "Vaciar fila actual" }).click();
    await stage.say(admin, "Vacía la fila para empezar de cero");
    await stage.pause(1.5);
  }
}
