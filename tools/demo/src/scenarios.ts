/**
 * Escenarios de la demo, en el orden de la presentación: registro, sobreventa, fila virtual y
 * validación en puerta. Cada uno narra lo que pasa en la terminal y en las ventanas.
 */
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Mailpit } from "./mailpit.js";
import { GUION, cueLabel } from "./guion.js";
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
  signUp,
  waitForTickets,
} from "./flows.js";

export interface DemoConfig {
  repoRoot: string;
  adminEmail: string;
  adminPassword: string;
  /** Evento numerado sin fila (escena de la sobreventa). */
  seatedEvent: string;
  /** Evento con fila virtual (la fila y la compra que se valida en puerta). */
  queueEvent: string;
  queueEventTitle: string;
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
  /** Orden que A compra durante la fila y sus entradas (se validan en puerta). */
  approvedOrder?: string;
  tickets: string[] = [];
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
    name: string,
  ): Promise<{ buyer: Buyer; created: boolean }> {
    const buyer = {
      name,
      email: `demo-${this.runId}-${label}@acceptme.com`,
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
    id: "registro",
    title: "Registro, verificación de email y sesión (RF01 · RF02)",
    detail:
      "identity: Argon2id, JWT EdDSA y refresh rotativo; el correo lo envía notifications. B también se registra.",
    async run(ctx) {
      const { stage } = ctx;
      const a = await ctx.a();
      const inbox = await ctx.inbox();
      await stage.arrange(a, inbox);
      const { buyer, created } = await ctx.register(a, "a", "Ana Demo");
      ctx.buyerA = buyer;
      if (!created) {
        await registerB(ctx);
        return `Registro frenado por el límite; sesiones con las cuentas anteriores`;
      }
      await stage.say(a, "Cuenta creada y sesión iniciada");
      await ctx.cue("registro", "cuenta", 1.5);
      const id = await ctx.showMail(ctx.buyerA.email, /verific|confirm/i);
      await ctx.cue("registro", "correo");
      const link = await ctx.mail.link(id, "verificar-email");
      await a.page.goto(link);
      await stage.say(a, "Abre el enlace del correo: email verificado");
      await ctx.cue("registro", "verificado");
      await registerB(ctx);
      return `Cuentas ${ctx.buyerA.email} (verificada) y ${ctx.buyerB!.email} creadas`;
    },
  },
  {
    id: "sobreventa",
    title: "Dos personas, la misma butaca: 0 % sobreventa (ASR03)",
    detail: "Ambos reservan a la vez; SELECT … FOR UPDATE deja pasar solo a uno (ADR-03).",
    needs: ["registro"],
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
    needs: ["registro"],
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
      ctx.approvedOrder = await checkoutAndPay(stage, a, ctx.buyerA!);
      ctx.tickets = await waitForTickets(a);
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
    needs: ["fila"],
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
      await page.getByLabel("Evento").selectOption({ label: config.queueEventTitle });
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
      await ctx.cue("puerta", "usada", 4);
      return `Entrada ${ticket}: aceptada y luego rechazada por reutilización`;
    },
  },
];

/** El comprador B se registra (sin narrar el correo): compite con A en sobreventa y fila. */
async function registerB(ctx: DemoContext): Promise<void> {
  const b = await ctx.b();
  await ctx.stage.arrange(await ctx.a(), b);
  ctx.buyerB = (await ctx.register(b, "b", "Bruno Demo")).buyer;
  await ctx.stage.say(b, "Comprador B también tiene cuenta: competirá con A");
  await ctx.stage.pause(2);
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
