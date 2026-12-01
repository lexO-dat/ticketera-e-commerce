/**
 * Escenario de la demo: un navegador con una ventana por actor (comprador A, comprador B, admin,
 * correo, puerta). Cada ventana tiene su propia sesión, un subtítulo con lo que está pasando y se
 * acomoda en pantalla según la escena (lado a lado cuando dos actores compiten).
 */
import { print } from "./print.js";
import { createInterface, type Interface } from "node:readline";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

export interface StageOptions {
  baseUrl: string;
  headless: boolean;
  /** Milisegundos entre cada acción de Playwright (para que se vea en vivo). */
  slowMo: number;
  /** Multiplica las pausas de narración (0 = sin pausas). */
  pace: number;
  /**
   * Modo presentador: en cada punto del guion la demo espera [Enter] en vez de una pausa fija, así
   * quien presenta habla a su ritmo.
   */
  present: boolean;
}

export interface Actor {
  name: string;
  context: BrowserContext;
  page: Page;
}

const COLORS: Record<string, string> = {
  "Comprador A": "#1f7a4d",
  "Comprador B": "#8a3ffc",
  Admin: "#b0410e",
  Correo: "#0b5cad",
  Puerta: "#5c5c5c",
};

const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";
const DIM = "\x1b[2m";
const CYAN = "\x1b[36m";
const YELLOW = "\x1b[33m";
const MAGENTA = "\x1b[35m";

export class Stage {
  private readonly actors = new Map<string, Actor>();
  private readonly captions = new WeakMap<Page, string>();
  private screen = { width: 1600, height: 900 };
  private readline?: Interface;
  /** Quien espera un [Enter] (inicio, marca ⏸ del guion, cierre). */
  private readonly enterWaiters: (() => void)[] = [];
  /** Pausa manual: [Enter] mientras la demo está en movimiento. */
  private paused = false;
  private readonly resumeWaiters: (() => void)[] = [];

  private constructor(
    private readonly browser: Browser,
    readonly options: StageOptions,
  ) {}

  static async open(options: StageOptions): Promise<Stage> {
    const browser = await chromium.launch({
      headless: options.headless,
      slowMo: options.slowMo,
      args: ["--ignore-certificate-errors", "--no-default-browser-check", "--no-first-run"],
    });
    return new Stage(browser, options);
  }

  /** Ventana (contexto aislado, con su propia sesión) de un actor; se crea la primera vez. */
  async actor(name: string): Promise<Actor> {
    const existing = this.actors.get(name);
    if (existing) return existing;
    const context = await this.browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: this.options.headless ? { width: 1280, height: 800 } : null,
      locale: "es-CL",
      timezoneId: "America/Santiago",
    });
    context.setDefaultTimeout(30_000);
    const page = await context.newPage();
    this.watch(page, name);
    const actor = { name, context, page };
    this.actors.set(name, actor);
    if (!this.options.headless && this.actors.size === 1) {
      this.screen = await page
        .evaluate(() => ({ width: screen.availWidth, height: screen.availHeight }))
        .catch(() => this.screen);
    }
    return actor;
  }

  /** Página nueva (pestaña) dentro de la ventana de un actor, con el mismo subtítulo. */
  async newTab(actor: Actor): Promise<Page> {
    const page = await actor.context.newPage();
    this.watch(page, actor.name);
    return page;
  }

  /**
   * Acomoda las ventanas: una sola ocupa toda la pantalla; varias se reparten en columnas
   * (o en una grilla de 2×2 si son más de dos). Las demás quedan detrás.
   */
  async arrange(...actors: Actor[]): Promise<void> {
    if (this.options.headless) return;
    const { width, height } = this.screen;
    const cols = actors.length <= 2 ? actors.length : 2;
    const rows = Math.ceil(actors.length / cols);
    for (const [index, actor] of actors.entries()) {
      const col = index % cols;
      const row = Math.floor(index / cols);
      await this.setBounds(actor.page, {
        left: Math.round((width / cols) * col),
        top: Math.round((height / rows) * row),
        width: Math.round(width / cols),
        height: Math.round(height / rows),
      });
      await actor.page.bringToFront();
    }
  }

  /**
   * Teclado: cada [Enter] continúa si la demo espera uno (inicio, marca ⏸, cierre); si no, pausa o
   * reanuda. La pausa se hace efectiva en el siguiente paso narrado y deja el navegador tal cual.
   * Solo con una terminal interactiva: con la entrada redirigida (pruebas) no hay pausa manual.
   */
  listen(): void {
    if (this.readline) return;
    this.readline = createInterface({ input: process.stdin, terminal: false });
    this.readline.on("line", () => {
      const waiter = this.enterWaiters.shift();
      if (waiter) return waiter();
      if (!process.stdin.isTTY) return;
      this.paused = !this.paused;
      if (this.paused) {
        print(
          `\n  ${YELLOW}${BOLD}⏯ Pausa${RESET}${YELLOW} al terminar el paso en curso. El navegador queda abierto; [Enter] para seguir.${RESET}`,
        );
      } else {
        print(`  ${YELLOW}${BOLD}▶ Sigue la demo${RESET}`);
        for (const resume of this.resumeWaiters.splice(0)) resume();
      }
    });
  }

  /** Punto de control: si se pidió pausa, espera aquí hasta el siguiente [Enter]. */
  async checkpoint(): Promise<void> {
    if (!this.paused) return;
    await new Promise<void>((resolve) => this.resumeWaiters.push(resolve));
  }

  /** Título de una escena: en la terminal y en todas las ventanas abiertas. */
  async scene(title: string, detail: string): Promise<void> {
    await this.checkpoint();
    print(`\n${BOLD}${CYAN}━━ ${title} ━━${RESET}\n${DIM}${detail}${RESET}`);
    for (const actor of this.actors.values()) await this.caption(actor.page, `${title}`);
  }

  /** Narra un paso: lo imprime y lo muestra como subtítulo en la ventana del actor. */
  async say(actor: Actor | Page, text: string): Promise<void> {
    const page = "page" in actor ? actor.page : actor;
    const who = "page" in actor ? actor.name : "";
    await this.checkpoint();
    print(`  ${who ? `${BOLD}${who}:${RESET} ` : ""}${text}`);
    await this.caption(page, text);
  }

  /** Actualiza el subtítulo de la ventana sin escribir en la terminal (sondas repetidas). */
  async show(actor: Actor, text: string): Promise<void> {
    await this.caption(actor.page, text);
  }

  /** Mensaje solo para la terminal. */
  log(text: string): void {
    print(`  ${text}`);
  }

  /**
   * Punto del guion (`label` = número en el PDF). Con `present` se detiene y muestra solo la
   * marca (⏸ 3.2) hasta [Enter]; si no, pausa en silencio lo justo para decir el texto
   * (~15 caracteres por segundo, mínimo `minSeconds`), escalado por `pace`.
   */
  async cue(text: string | undefined, minSeconds = 3, label?: string): Promise<void> {
    await this.checkpoint();
    if (this.options.present && label) {
      await this.waitEnter(`${BOLD}⏸ ${label}${RESET}${YELLOW}`);
      return;
    }
    await this.pause(Math.max(minSeconds, (text?.length ?? 0) / 15));
  }

  /** Marca el tramo «Mientras corre» del guion (no detiene la demo). */
  meanwhile(label: string): void {
    if (this.options.present)
      print(`  ${MAGENTA}${BOLD}⏵ ${label}${RESET}${MAGENTA} · mientras corre${RESET}`);
  }

  /** Espera [Enter] en la terminal (modo presentador y fin de la demo). */
  async waitEnter(action: string): Promise<void> {
    this.listen();
    process.stdout.write(`  ${YELLOW}${action}  [Enter]${RESET} `);
    await new Promise<void>((resolve) => this.enterWaiters.push(resolve));
    if (!process.stdin.isTTY) process.stdout.write("\n");
  }

  /** Pausa de narración; respeta la pausa manual (se alarga mientras esté pausada). */
  async pause(seconds: number): Promise<void> {
    let remaining = seconds * 1000 * this.options.pace;
    while (remaining > 0) {
      await this.checkpoint();
      const step = Math.min(250, remaining);
      await new Promise((resolve) => setTimeout(resolve, step));
      remaining -= step;
    }
    await this.checkpoint();
  }

  url(path: string): string {
    return new URL(path, this.options.baseUrl).toString();
  }

  /** Captura de cada ventana abierta (para revisar una escena que falló). */
  async snapshot(dir: string, prefix: string): Promise<string[]> {
    const files: string[] = [];
    for (const actor of this.actors.values()) {
      const file = `${dir}/${prefix}-${actor.name.toLowerCase().replaceAll(" ", "-")}.png`;
      const ok = await actor.page
        .screenshot({ path: file, fullPage: false })
        .then(() => true)
        .catch(() => false);
      if (ok) files.push(file);
    }
    return files;
  }

  async close(): Promise<void> {
    this.readline?.close();
    await this.browser.close().catch(() => undefined);
  }

  private watch(page: Page, name: string): void {
    page.on("load", () => {
      const text = this.captions.get(page);
      if (text) void this.paint(page, name, text).catch(() => undefined);
    });
    page.on("dialog", (dialog) => {
      print(`  ${DIM}${name} acepta el diálogo: ${dialog.message()}${RESET}`);
      void dialog.accept();
    });
  }

  private async caption(page: Page, text: string): Promise<void> {
    this.captions.set(page, text);
    const name = [...this.actors.values()].find((a) => a.context === page.context())?.name ?? "";
    await this.paint(page, name, text).catch(() => undefined);
  }

  private async paint(page: Page, name: string, text: string): Promise<void> {
    await page.evaluate(
      ({ name, text, color }) => {
        const id = "__demo_caption__";
        let box = document.getElementById(id);
        if (!box) {
          box = document.createElement("div");
          box.id = id;
          box.setAttribute(
            "style",
            [
              "position:fixed",
              "left:12px",
              "bottom:12px",
              "z-index:2147483647",
              "max-width:min(680px,calc(100vw - 24px))",
              "padding:10px 14px",
              "border-radius:10px",
              "background:rgba(17,17,17,.88)",
              "color:#fff",
              "font:15px/1.35 system-ui,sans-serif",
              "box-shadow:0 6px 24px rgba(0,0,0,.25)",
              "pointer-events:none",
            ].join(";"),
          );
          document.body.appendChild(box);
        }
        box.innerHTML = "";
        const badge = document.createElement("strong");
        badge.textContent = name;
        badge.setAttribute(
          "style",
          `display:inline-block;margin-right:8px;padding:1px 8px;border-radius:999px;background:${color}`,
        );
        const span = document.createElement("span");
        span.textContent = text;
        box.append(badge, span);
      },
      { name, text, color: COLORS[name] ?? "#333" },
    );
  }

  private async setBounds(
    page: Page,
    bounds: { left: number; top: number; width: number; height: number },
  ): Promise<void> {
    try {
      const cdp = await page.context().newCDPSession(page);
      const { windowId } = (await cdp.send("Browser.getWindowForTarget")) as { windowId: number };
      await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
      await cdp.send("Browser.setWindowBounds", { windowId, bounds });
      await cdp.detach();
    } catch {
      // Algunos gestores de ventanas no permiten moverlas: la demo sigue igual.
    }
  }
}
