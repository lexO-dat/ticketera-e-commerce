/** Acciones de usuario sobre la web real (mismos clics que haría una persona). */
import type { Locator, Page } from "playwright";
import type { Actor, Stage } from "./stage.js";

/** Input, select o textarea que sigue a la etiqueta `label` (los `Field` de la web). */
export function field(page: Page, label: string): Locator {
  return page.locator(
    `xpath=//label[normalize-space(.)="${label}"]/following-sibling::*[self::input or self::select or self::textarea][1]`,
  );
}

/**
 * Registro desde /auth. Devuelve "rate-limited" si el gateway lo frena (5 registros por IP cada
 * 10 min): pasa al repetir la demo seguido desde el mismo equipo.
 */
export async function signUp(
  stage: Stage,
  actor: Actor,
  user: { name: string; email: string; password: string },
): Promise<"created" | "rate-limited"> {
  const { page } = actor;
  await page.goto(stage.url("/auth?mode=signup"));
  await stage.say(actor, `Crea su cuenta: ${user.email}`);
  await field(page, "Nombre completo").fill(user.name);
  await field(page, "Email").fill(user.email);
  await field(page, "Contraseña").fill(user.password);
  await page.getByRole("button", { name: "Crear mi cuenta" }).click();
  return Promise.race([
    page.waitForURL(/\/mi-cuenta/).then(() => "created" as const),
    page
      .getByText("Demasiados intentos")
      .waitFor()
      .then(() => "rate-limited" as const),
  ]);
}

export async function logIn(
  stage: Stage,
  actor: Actor,
  email: string,
  password: string,
  landing: RegExp,
): Promise<void> {
  const { page } = actor;
  await page.goto(stage.url("/auth"));
  await stage.say(actor, `Inicia sesión como ${email}`);
  await field(page, "Email").fill(email);
  await field(page, "Contraseña").fill(password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await page.waitForURL(landing);
}

/** Abre la ficha del evento y entra a "Elegir asientos" de la primera fecha. */
export async function openSeatMap(stage: Stage, actor: Actor, slug: string): Promise<void> {
  const { page } = actor;
  await page.goto(stage.url(`/evento/${slug}`));
  await page.getByRole("link", { name: "Elegir asientos" }).first().click();
  await page.waitForURL(/\/comprar\//);
}

/** Butacas libres del mapa (círculos blancos), en orden. */
function freeSeats(page: Page): Locator {
  return page.locator('svg[aria-label="Mapa de asientos"] circle[fill="#ffffff"]');
}

/** Marca `count` butacas libres y devuelve sus nombres ("Sector · Fila X · Asiento N"). */
export async function pickSeats(actor: Actor, count: number, skip = 0): Promise<string[]> {
  const seats = freeSeats(actor.page);
  await seats.first().waitFor();
  const titles: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const seat = seats.nth(skip);
    const title = (await seat.locator("title").textContent()) ?? "";
    await seat.scrollIntoViewIfNeeded();
    await seat.click({ force: true });
    titles.push(title);
  }
  return titles;
}

/** Marca una butaca concreta por su nombre. */
export async function pickSeatByTitle(actor: Actor, title: string): Promise<void> {
  const seat = actor.page
    .locator('svg[aria-label="Mapa de asientos"] circle')
    .filter({ has: actor.page.locator("title", { hasText: title }) })
    .first();
  await seat.scrollIntoViewIfNeeded();
  await seat.click({ force: true });
}

export async function continueToCart(actor: Actor): Promise<void> {
  await actor.page.getByRole("button", { name: "Continuar al carro" }).click();
  await actor.page.waitForURL(/\/carro/);
}

export async function emptyCart(stage: Stage, actor: Actor): Promise<void> {
  const { page } = actor;
  const remove = page.getByText("Quitar", { exact: true });
  // El carro se carga en el cliente y muestra «vacío» mientras carga: se espera a que la red quede
  // quieta, se quitan los ítems y se recarga para confirmar (si no, una reserva vieja se pagaría
  // junto con la siguiente compra).
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.goto(stage.url("/carro"));
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
    if ((await remove.count()) === 0) return;
    while ((await remove.count()) > 0) {
      // El botón puede desaparecer justo al quitar el último ítem: clic con timeout corto.
      await remove
        .first()
        .click({ timeout: 3000 })
        .catch(() => undefined);
      await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
    }
  }
  throw new Error(`No se pudo vaciar el carro de ${actor.name}`);
}

/**
 * Carro → checkout → formulario de webpay-mock → retorno. El resultado del pago lo decide el
 * dominio del email del comprador (ADR-07). Devuelve el código de la orden.
 */
export async function checkoutAndPay(
  stage: Stage,
  actor: Actor,
  buyer: { name: string; email: string },
  /** Se llama con el formulario del adquirente en pantalla, antes de pagar (punto del guion). */
  atPaymentForm?: () => Promise<void>,
): Promise<string> {
  const { page } = actor;
  await page.goto(stage.url("/carro"));
  await stage.say(actor, "Revisa el carro y va a pagar");
  await stage.pause(1.5);
  await page.getByRole("link", { name: "Ir a pagar" }).click();
  await page.waitForURL(/\/checkout/);
  await stage.say(actor, `Completa sus datos (email ${buyer.email})`);
  await field(page, "Nombre completo").fill(buyer.name);
  await field(page, "Email").fill(buyer.email);
  await field(page, "RUT o documento").fill("11.111.111-1");
  await stage.pause(1);
  await page.getByRole("button", { name: /^Pagar \$/ }).click();
  await page.waitForURL(/\/webpay\/form/);
  await stage.say(actor, "Formulario del adquirente (webpay-mock): paga");
  if (atPaymentForm) await atPaymentForm();
  else await stage.pause(2);
  await page.getByRole("button", { name: "Pagar", exact: true }).click();
  await page.waitForURL(/\/orden\//);
  const code = new URL(page.url()).pathname.split("/").pop() ?? "";
  return decodeURIComponent(code);
}

/** Espera la orden confirmada y las entradas emitidas; devuelve los códigos de las entradas. */
export async function waitForTickets(actor: Actor): Promise<string[]> {
  const { page } = actor;
  await page.getByRole("heading", { name: "¡Compra confirmada!" }).waitFor({ timeout: 45_000 });
  const qrs = page.locator('img[alt^="Código QR de la entrada"]');
  await qrs.first().waitFor({ timeout: 45_000 });
  await qrs.first().scrollIntoViewIfNeeded();
  const alts = await qrs.evaluateAll((imgs) => imgs.map((img) => img.getAttribute("alt") ?? ""));
  return alts.map((alt) => alt.replace("Código QR de la entrada ", "").trim());
}
