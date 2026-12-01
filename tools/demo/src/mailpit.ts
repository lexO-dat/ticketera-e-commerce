/** Bandeja de Mailpit (SMTP de desarrollo): busca correos y extrae enlaces. */

interface MessageSummary {
  ID: string;
  Subject: string;
  Created: string;
}

export class Mailpit {
  constructor(readonly url: string) {}

  /** Espera hasta que llegue un correo para `to` cuyo asunto contenga `subject`. */
  async waitFor(to: string, subject: RegExp, timeoutMs = 30_000): Promise<MessageSummary> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const query = encodeURIComponent(`to:"${to}"`);
      const response = await fetch(`${this.url}/api/v1/search?query=${query}&limit=50`).catch(
        () => null,
      );
      if (response?.ok) {
        const body = (await response.json()) as { messages?: MessageSummary[] };
        const match = (body.messages ?? []).find((m) => subject.test(m.Subject));
        if (match) return match;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw new Error(`No llegó un correo "${subject.source}" para ${to} en ${timeoutMs / 1000} s`);
  }

  /** Todos los correos de un destinatario (más nuevos primero). */
  async list(to: string): Promise<MessageSummary[]> {
    const query = encodeURIComponent(`to:"${to}"`);
    const response = await fetch(`${this.url}/api/v1/search?query=${query}&limit=50`);
    const body = (await response.json()) as { messages?: MessageSummary[] };
    return body.messages ?? [];
  }

  /** Primer enlace del correo que contenga `fragment` (p. ej. "verificar-email"). */
  async link(id: string, fragment: string): Promise<string> {
    const response = await fetch(`${this.url}/api/v1/message/${id}`);
    const body = (await response.json()) as { HTML?: string; Text?: string };
    const source = `${body.HTML ?? ""}\n${body.Text ?? ""}`;
    const match = source.match(new RegExp(`https?://[^\\s"'<>]*${fragment}[^\\s"'<>]*`));
    if (!match) throw new Error(`El correo ${id} no trae un enlace con "${fragment}"`);
    return match[0].replaceAll("&amp;", "&");
  }

  viewUrl(id: string): string {
    return `${this.url}/view/${id}`;
  }
}
