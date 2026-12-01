/**
 * Demo guiada de la plataforma: abre el navegador (Playwright) y recorre todos los escenarios con
 * subtítulos en pantalla; corre en vivo el simulador de carga y la prueba de failover.
 *
 *   npm run demo -w @tools/demo                       # todo
 *   npm run demo -w @tools/demo -- --only compra,fila # algunas escenas
 *   npm run demo -w @tools/demo -- --step             # espera Enter entre escenas (para presentar)
 *
 * Normalmente se lanza con `scripts/demo.sh`, que además levanta el stack.
 */
import { print } from "./print.js";
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { request } from "playwright";
import { Mailpit } from "./mailpit.js";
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
    pace: { type: "string", default: "1" },
    slowmo: { type: "string", default: "200" },
    bots: { type: "string", default: "300" },
    slots: { type: "string", default: "30" },
    ramp: { type: "string", default: "20" },
    failover: { type: "string", default: "gateway,redis,postgres" },
    "keep-open": { type: "boolean", default: false },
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
  });
  const ctx = new DemoContext(stage, new Mailpit(args.mailpit!), {
    repoRoot,
    adminEmail: args["admin-email"]!,
    adminPassword: args["admin-password"]!,
    seatedEvent: "clasico-de-invierno",
    seatedEventTitle: "Clásico de Invierno",
    queueEvent: "ruido-blanco",
    queueEventTitle: "Ruido Blanco",
    loadEvent: "lumen-tour-santiago",
    bots: Number(args.bots),
    slots: Number(args.slots),
    ramp: Number(args.ramp),
    failover: args.failover!,
  });
  const prompt = args.step
    ? createInterface({ input: process.stdin, output: process.stdout })
    : null;

  const selected = plan();
  print(`${BOLD}Demo Ticketera${RESET} · ${selected.length} escenas · ${baseUrl}`);
  const failedIds = new Set<string>();
  for (const [index, scene] of selected.entries()) {
    // Si falló una escena de la que depende (p. ej. sin compra no hay entrada que validar), se
    // omite con el motivo en vez de fallar con un timeout confuso.
    const blocker = (scene.needs ?? []).find((need) => failedIds.has(need));
    if (blocker) {
      failedIds.add(scene.id);
      const note = `se omite porque falló «${blocker}»`;
      ctx.results.push({ scene: scene.title, ok: false, note });
      print(`\n${YELLOW}↷ ${index + 1}/${selected.length} ${scene.title}: ${note}${RESET}`);
      continue;
    }
    if (prompt)
      await prompt.question(
        `\n${YELLOW}[Enter] ${index + 1}/${selected.length} ${scene.title}${RESET} `,
      );
    await stage.scene(`${index + 1}/${selected.length} · ${scene.title}`, scene.detail);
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

  if (args["keep-open"] && !args.headless) {
    const rl = prompt ?? createInterface({ input: process.stdin, output: process.stdout });
    await rl.question(`\n${YELLOW}Las ventanas siguen abiertas. [Enter] para cerrar.${RESET} `);
  }
  prompt?.close();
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
