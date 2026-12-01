/**
 * Escenario de la demo: un navegador con una ventana por actor (comprador A, comprador B, admin,
 * correo, puerta). Cada ventana tiene su propia sesión, un subtítulo con lo que está pasando y se
 * acomoda en pantalla según la escena (lado a lado cuando dos actores compiten).
 */
import { print } from "./print.js";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

export interface StageOptions {
  baseUrl: string;
  headless: boolean;
  /** Milisegundos entre cada acción de Playwright (para que se vea en vivo). */
  slowMo: number;
  /** Multiplica las pausas de narración (0 = sin pausas). */
  pace: number;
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

export class Stage {
  private readonly actors = new Map<string, Actor>();
  private readonly captions = new WeakMap<Page, string>();
  private screen = { width: 1600, height: 900 };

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

  /** Título de una escena: en la terminal y en todas las ventanas abiertas. */
  async scene(title: string, detail: string): Promise<void> {
    print(`\n${BOLD}${CYAN}━━ ${title} ━━${RESET}\n${DIM}${detail}${RESET}`);
    for (const actor of this.actors.values()) await this.caption(actor.page, `${title}`);
  }

  /** Narra un paso: lo imprime y lo muestra como subtítulo en la ventana del actor. */
  async say(actor: Actor | Page, text: string): Promise<void> {
    const page = "page" in actor ? actor.page : actor;
    const who = "page" in actor ? actor.name : "";
    print(`  ${who ? `${BOLD}${who}:${RESET} ` : ""}${text}`);
    await this.caption(page, text);
  }

  /** Mensaje solo para la terminal. */
  log(text: string): void {
    print(`  ${text}`);
  }

  async pause(seconds: number): Promise<void> {
    const ms = seconds * 1000 * this.options.pace;
    if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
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
