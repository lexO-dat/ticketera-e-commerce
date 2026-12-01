/** Comandos de terminal que la demo corre en vivo (simulador, failover, verificaciones). */
import { print } from "./print.js";
import { spawn } from "node:child_process";

const DIM = "\x1b[2m";
const RESET = "\x1b[0m";

export interface RunResult {
  code: number;
  output: string;
}

/**
 * Corre un comando desde la raíz del repo mostrando su salida con sangría. No lanza si falla:
 * devuelve el código para que la escena decida.
 */
export function run(command: string, args: string[], cwd: string): Promise<RunResult> {
  print(`  ${DIM}$ ${[command, ...args].join(" ")}${RESET}`);
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const forward = (chunk: Buffer) => {
      const text = chunk.toString();
      output += text;
      process.stdout.write(
        text
          .split("\n")
          .map((line, index, all) => (index === all.length - 1 && line === "" ? "" : `    ${line}`))
          .join("\n"),
      );
    };
    child.stdout.on("data", forward);
    child.stderr.on("data", forward);
    child.on("error", (error) => {
      output += String(error);
      resolve({ code: 127, output });
    });
    child.on("close", (code) => resolve({ code: code ?? 1, output }));
  });
}
