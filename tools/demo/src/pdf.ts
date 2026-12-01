/**
 * Genera el guion en PDF desde guion.ts con el Chromium de Playwright (sin dependencias extra).
 *
 *   npm run guion -w @tools/demo            # escribe tools/demo/guion.pdf
 */
import { chromium } from "playwright";
import { CLOSING, GUION, OPENING, cueLabel, sceneNumber } from "./guion.js";

interface SceneInfo {
  id: string;
  title: string;
  detail: string;
}

const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function html(scenes: SceneInfo[]): string {
  const index = scenes
    .map((scene) => `<li><b>${sceneNumber(scene.id)}</b> ${escape(scene.title)}</li>`)
    .join("");

  const body = scenes
    .map((scene) => {
      const script = GUION[scene.id];
      if (!script) return "";
      const n = sceneNumber(scene.id);
      const cues = Object.entries(script.cues)
        .map(
          ([cue, say]) => `
          <div class="cue">
            <div class="label"><span>${cueLabel(scene.id, cue)}</span></div>
            <div>
              <p class="screen">En pantalla: ${escape(script.screens[cue] ?? "")}</p>
              <p class="say">${escape(say)}</p>
            </div>
          </div>`,
        )
        .join("");
      const meanwhile = script.meanwhile?.length
        ? `<div class="meanwhile"><p class="screen">Mientras corre (no hay que presionar nada):</p><ul>${script.meanwhile
            .map((point) => `<li>${escape(point)}</li>`)
            .join("")}</ul></div>`
        : "";
      return `
        <section>
          <h2><span class="num">${n}</span>${escape(scene.title)}</h2>
          <p class="detail">${escape(scene.detail)}</p>
          <div class="cue intro">
            <div class="label"><span>${n}</span></div>
            <div><p class="screen">Al empezar la escena</p><p class="say">${escape(script.intro)}</p></div>
          </div>
          ${meanwhile}
          ${cues}
        </section>`;
    })
    .join("");

  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>Guion de la demo · Ticketera</title>
<style>
  @page { size: A4; margin: 18mm 16mm; }
  * { box-sizing: border-box; }
  body { font: 11pt/1.5 -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; color: #1b1b1b; }
  h1 { font-size: 24pt; margin: 0 0 4pt; letter-spacing: -0.01em; }
  .sub { color: #555; margin: 0 0 14pt; }
  .how { background: #f3f1ec; border-radius: 8pt; padding: 10pt 14pt; margin: 0 0 14pt; }
  .how p { margin: 4pt 0; }
  code { font: 10pt ui-monospace, Menlo, Consolas, monospace; background: #e8e5de; padding: 1pt 4pt; border-radius: 3pt; }
  ol.index { columns: 2; padding-left: 0; list-style: none; margin: 0; }
  ol.index li { margin: 2pt 0; }
  ol.index b { display: inline-block; width: 18pt; color: #8a3ffc; }
  section { margin-top: 18pt; }
  h2 { break-after: avoid; }
  h2 { font-size: 15pt; margin: 0 0 2pt; display: flex; align-items: center; gap: 8pt; }
  .num { display: inline-grid; place-items: center; width: 22pt; height: 22pt; border-radius: 50%; background: #1b1b1b; color: #fff; font-size: 11pt; }
  .detail { color: #666; font-size: 9.5pt; margin: 0 0 10pt 30pt; }
  .cue { display: grid; grid-template-columns: 48pt 1fr; gap: 8pt; padding: 8pt 0; border-top: 1px solid #e4e1da; break-inside: avoid; }
  .cue.intro { border-top: 0; }
  .label span { display: inline-block; min-width: 34pt; text-align: center; font-weight: 700; font-size: 10.5pt; color: #fff; background: #8a3ffc; border-radius: 999px; padding: 1pt 7pt; }
  .intro .label span { background: #1b1b1b; }
  .screen { margin: 0 0 3pt; color: #6b6b6b; font-size: 9.5pt; font-style: italic; }
  .say { margin: 0; font-size: 11.5pt; }
  .meanwhile { margin: 4pt 0 6pt 56pt; padding: 6pt 10pt; border-left: 3px solid #0b5cad; background: #f4f8fc; break-inside: avoid; }
  .meanwhile ul { margin: 2pt 0 0; padding-left: 14pt; }
  .meanwhile li { margin: 2pt 0; }
  .bookend { break-inside: avoid; }
</style></head>
<body>
  <h1>Guion de la demo</h1>
  <p class="sub">Ticketera · Plataforma de e-commerce y ticketing · modelo 4+1</p>
  <div class="how">
    <p><b>Cómo usarlo.</b> Lanza la demo en modo presentador: <code>scripts/demo.sh --present</code>.
    Cuando todo esté arriba, el navegador queda en la portada esperando: presiona <b>[Enter]</b> para empezar.</p>
    <p>Cuando la terminal muestre <b>3.2 [Enter]</b>, la demo está detenida en el punto 3.2 de este guion:
    di ese texto y presiona <b>[Enter]</b> para que siga. Lo que dice «En pantalla» es lo que el público
    está viendo en ese momento.</p>
    <p>Si necesitas detenerte en cualquier momento, presiona <b>[Enter]</b> mientras la demo avanza: se
    pausa al terminar el paso en curso con la web abierta, y otro <b>[Enter]</b> la reanuda.</p>
  </div>
  <ol class="index">${index}</ol>
  <section class="bookend">
    <h2><span class="num">0</span>Apertura</h2>
    <div class="cue intro"><div class="label"><span>0</span></div><div><p class="screen">Antes de abrir el navegador</p><p class="say">${escape(OPENING)}</p></div></div>
  </section>
  ${body}
  <section class="bookend">
    <h2><span class="num">✓</span>Cierre</h2>
    <div class="cue intro"><div class="label"><span>fin</span></div><div><p class="screen">Resumen en la terminal con ✔ por escena</p><p class="say">${escape(CLOSING)}</p></div></div>
  </section>
</body></html>`;
}

export async function writeGuionPdf(path: string, scenes: SceneInfo[]): Promise<void> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(html(scenes), { waitUntil: "load" });
    await page.pdf({ path, format: "A4", printBackground: true, preferCSSPageSize: true });
  } finally {
    await browser.close();
  }
}
