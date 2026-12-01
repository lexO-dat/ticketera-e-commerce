/** Salida de la demo en la terminal (el lint del repo reserva `console` para errores). */
export function print(text = ""): void {
  process.stdout.write(`${text}\n`);
}
