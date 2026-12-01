/**
 * Demo guiada de la plataforma: abre el navegador (Playwright) y recorre todos los escenarios con
 * subtítulos en pantalla: registro, sobreventa, fila virtual y validación en puerta.
 *
 *   npm run demo -w @tools/demo                       # todo
 *   npm run demo -w @tools/demo -- --only fila,puerta # algunas escenas
 *   npm run demo -w @tools/demo -- --present          # modo presentador: guion + [Enter] en cada punto
 *   npm run guion -w @tools/demo                      # genera el guion en PDF (tools/demo/guion.pdf)
 *
 * Normalmente se lanza con `scripts/demo.sh`, que además levanta el stack.
 */
import { print } from "./print.js";
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { request } from "playwright";
import { Mailpit } from "./mailpit.js";
import { CLOSING, GUION, OPENING, sceneNumber } from "./guion.js";
import { writeGuionPdf } from "./pdf.js";
import { DemoContext, scenes, type Scene } from "./scenarios.js";
import { Stage } from "./stage.js";

const { values: args } = parseArgs({
  options: {
    "base-url": { type: "string", default: "https://localhost:8443" },
    mailpit: { type: "string", default: "http://localhost:8025" },
    only: { type: "string" },
    skip: { type: "string" },
    headless: { type: "boolean", default: false },
    step: { type: "boolean", default: false },
    present: { type: "boolean", default: false },
    "guion-pdf": { type: "string" },
    pace: { type: "string", default: "1" },
    slowmo: { type: "string", default: "200" },
    /** Sin la espera de [Enter] al inicio ni al final (para correrla de corrido). */
    "no-wait": { type: "boolean", default: false },
    "admin-email": { type: "string", default: "admin@ticketera.local" },
    "admin-password": { type: "string", default: "admin-dev-password-123" },
    list: { type: "boolean", default: false },
  },
});

const BOLD = "\x1b[1m";
const GREEN = "\x1b[32m";
const RED = "\x1b[31m";
const YELLOW = "\x1b[33m";
const RESET = "\x1b[0m";

const ids = new Set(scenes.map((scene) => scene.id));
const parseList = (value?: string) =>
  (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

if (args["guion-pdf"]) {
  const file = resolve(args["guion-pdf"]);
  await writeGuionPdf(file, scenes);
  print(`Guion escrito en ${file}`);
  process.exit(0);
}

if (args.list) {
  for (const scene of scenes) print(`${scene.id.padEnd(12)} ${scene.title}`);
  process.exit(0);
}

for (const id of [...parseList(args.only), ...parseList(args.skip)]) {
  if (!ids.has(id)) {
    console.error(`Escena desconocida: ${id}. Disponibles: ${[...ids].join(", ")}`);
    process.exit(2);
  }
}

/** Escenas pedidas más las que necesitan (p. ej. "puerta" necesita una compra). */
function plan(): Scene[] {
  const only = parseList(args.only);
  const skip = new Set(parseList(args.skip));
  const wanted = new Set(
    only.length > 0 ? only : scenes.map((s) => s.id).filter((id) => !skip.has(id)),
  );
  const add = (id: string) => {
    if (wanted.has(id)) return;
    wanted.add(id);
    for (const need of scenes.find((s) => s.id === id)?.needs ?? []) add(need);
  };
  for (const id of [...wanted])
    for (const need of scenes.find((s) => s.id === id)?.needs ?? []) add(need);
  return scenes.filter((scene) => wanted.has(scene.id));
}

async function ready(baseUrl: string): Promise<void> {
  // El borde de desarrollo usa un certificado autofirmado: se ignora solo en esta sonda.
  const client = await request.newContext({ ignoreHTTPSErrors: true });
  try {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      const ok = await client
        .get(baseUrl, { timeout: 5000 })
        .then((r) => r.ok())
        .catch(() => false);
      if (ok) return;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  } finally {
    await client.dispose();
  }
  throw new Error(`${baseUrl} no responde. ¿Está arriba el stack? (npm run infra:up)`);
}

async function main(): Promise<number> {
  const baseUrl = args["base-url"]!;
  await ready(baseUrl);

  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  const stage = await Stage.open({
    baseUrl,
    headless: args.headless!,
    slowMo: Number(args.slowmo),
    pace: Number(args.pace),
    present: args.present!,
  });
  const ctx = new DemoContext(stage, new Mailpit(args.mailpit!), {
    repoRoot,
    adminEmail: args["admin-email"]!,
    adminPassword: args["admin-password"]!,
    seatedEvent: "clasico-de-invierno",
    queueEvent: "ruido-blanco",
    queueEventTitle: "Ruido Blanco",
  });
  const selected = plan();
  const interactive = !args.headless && !args["no-wait"];
  print(`${BOLD}Demo Ticketera${RESET} · ${selected.length} escenas · ${baseUrl}`);
  if (args.present) {
    print(
      `${YELLOW}Modo presentador: en cada ⏸ di ese punto del guion (tools/demo/guion.pdf) y presiona [Enter].${RESET}`,
    );
  }
  stage.listen();
  if (interactive) {
    // Todo queda arriba y la web abierta en la portada; la demo parte cuando el presentador quiera.
    const first = await ctx.a();
    await stage.arrange(first);
    await first.page.goto(stage.url("/"));
    await stage.show(first, "Lista para empezar");
    print(
      `\n${GREEN}${BOLD}Todo listo.${RESET} Durante la demo, [Enter] la pausa en el siguiente paso (la web queda abierta) y otro [Enter] la reanuda.`,
    );
    await stage.waitEnter(`${BOLD}▶ Empezar la demo${RESET}${YELLOW}`);
  }
  await stage.cue(OPENING, 2, "0");
  const failedIds = new Set<string>();
  for (const scene of selected) {
    // Si falló una escena de la que depende (p. ej. sin compra no hay entrada que validar), se
    // omite con el motivo en vez de fallar con un timeout confuso.
    const blocker = (scene.needs ?? []).find((need) => failedIds.has(need));
    if (blocker) {
      failedIds.add(scene.id);
      const note = `se omite porque falló «${blocker}»`;
      ctx.results.push({ scene: scene.title, ok: false, note });
      print(`\n${YELLOW}↷ ${sceneNumber(scene.id)} · ${scene.title}: ${note}${RESET}`);
      continue;
    }
    if (args.step && !args.present) {
      await stage.waitEnter(`Escena ${sceneNumber(scene.id)} · ${scene.title}`);
    }
    const n = sceneNumber(scene.id);
    await stage.scene(`${n} · ${scene.title}`, scene.detail);
    await stage.cue(GUION[scene.id]?.intro, 2, String(n));
    const started = Date.now();
    try {
      const note = await scene.run(ctx);
      ctx.results.push({ scene: scene.title, ok: true, note });
      print(`  ${GREEN}✔ ${note}${RESET} (${Math.round((Date.now() - started) / 1000)} s)`);
    } catch (error) {
      failedIds.add(scene.id);
      const note = error instanceof Error ? error.message.split("\n")[0]! : String(error);
      ctx.results.push({ scene: scene.title, ok: false, note });
      print(`  ${RED}✘ ${note}${RESET}`);
      const dir = resolve(repoRoot, "tools/demo/.data/fallas");
      await mkdir(dir, { recursive: true });
      const shots = await stage.snapshot(dir, scene.id);
      if (shots.length > 0) print(`    Capturas: ${dir}`);
    }
  }

  print(`\n${BOLD}Resumen${RESET}`);
  for (const result of ctx.results) {
    print(`  ${result.ok ? `${GREEN}✔` : `${RED}✘`}${RESET} ${result.scene}: ${result.note}`);
  }
  const failed = ctx.results.filter((r) => !r.ok).length;
  await stage.cue(CLOSING, 2, "fin");

  if (interactive) {
    print(
      `\n${GREEN}La demo terminó. Las ventanas siguen abiertas para mostrar lo que quieras.${RESET}`,
    );
    await stage.waitEnter("Cerrar las ventanas y salir");
  }
  await stage.close();
  return failed === 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(`${RED}${error instanceof Error ? error.message : String(error)}${RESET}`);
    process.exit(1);
  },
);
