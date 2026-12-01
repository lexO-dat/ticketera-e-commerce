/**
 * Guion de la presentación: lo que conviene decir en cada momento de la demo. Es la única fuente:
 * `npm run guion -w @tools/demo` genera el PDF (tools/demo/guion.pdf) y la demo usa la misma
 * numeración: con `--present` se detiene en cada punto (`⏸ 3.2`) y avanza con [Enter].
 */

export interface SceneScript {
  /** Se dice al empezar la escena: qué se va a ver y por qué importa. */
  intro: string;
  /** Momentos clave dentro de la escena, en orden: lo que se dice. */
  cues: Record<string, string>;
  /** Qué está en pantalla en cada momento (mismas claves que `cues`). */
  screens: Record<string, string>;
  /** Temas para comentar mientras corre algo largo (simulador, failover). */
  meanwhile?: string[];
}

export const OPENING =
  "Esta es la plataforma de e-commerce y ticketing que diseñamos con el modelo 4+1. Todo corre en servicios propios en Docker: web, gateway, identity, catálogo, fila virtual, inventario, órdenes, pagos, entradas y notificaciones, más Postgres, Redis y RabbitMQ; lo único simulado es el adquirente bancario, Webpay. Vamos a ver cuatro escenarios: el registro de una cuenta, dos personas compitiendo por la misma butaca, la fila virtual en una venta masiva y la validación de la entrada en la puerta. La demo la maneja un navegador automático; yo voy narrando qué pasa por dentro.";

export const CLOSING =
  "Con esto vimos el recorrido completo de una entrada: una cuenta segura con Argon2id y JWT, cero sobreventa gracias al bloqueo pesimista, una fila virtual que admite compradores a una tasa controlada y una validación en puerta que impide usar la misma entrada dos veces. Cada una de estas decisiones está trazada a un ADR en el repositorio.";

export const GUION: Record<string, SceneScript> = {
  registro: {
    intro:
      "Partimos registrando a los dos compradores que después van a competir, A y B. Reemplazamos el login de Supabase por nuestro servicio identity: contraseñas con Argon2id, tokens JWT firmados con EdDSA de 15 minutos y un refresh token rotativo en cookie HttpOnly.",
    cues: {
      cuenta:
        "La cuenta ya existe y la sesión está iniciada. La web nunca ve el token: la maneja el servidor de la web como BFF (ADR-08).",
      correo:
        "El registro publicó un evento en RabbitMQ; el servicio de notificaciones, en Python, lo consumió y mandó este correo. En desarrollo cae en Mailpit, una bandeja local; en producción es SMTP real.",
      verificado:
        "El enlace es de un solo uso y vence en 24 horas. Con eso la cuenta queda verificada.",
    },
    screens: {
      cuenta: "Comprador A crea su cuenta y entra a «Mi cuenta».",
      correo: "Ventana Correo: llega «Confirma tu correo en Ticketera» a Mailpit.",
      verificado: "Comprador A abre el enlace: «Email verificado».",
    },
  },
  sobreventa: {
    intro:
      "La meta más dura: cero por ciento de sobreventa. Dos personas van a intentar comprar exactamente la misma butaca al mismo tiempo.",
    cues: {
      "misma-butaca":
        "Ambos tienen marcada la misma butaca. Ahora los dos aprietan continuar a la vez. Esperen el resultado.",
      resultado:
        "Solo uno la obtuvo. El bloqueo pesimista serializa las dos transacciones, y además hay una restricción única en la base como última línea de defensa. Cuesta algo de latencia en los peaks, y eso lo compensa la fila virtual.",
    },
    screens: {
      "misma-butaca": "A y B lado a lado, con la misma butaca marcada.",
      resultado: "Uno llega al carro; el otro ve «fueron tomadas por otra persona».",
    },
  },
  fila: {
    intro:
      "La fila virtual, que agregamos a la arquitectura (ADR-06). Cuando abre una venta masiva, en vez de dejar entrar a todos a pelear por butacas, se admite gente a una tasa controlada.",
    cues: {
      config:
        "El administrador deja la fila de este evento con un solo cupo simultáneo, para que se note. En un evento real serían cientos.",
      admitido:
        "El comprador A llegó primero: está admitido y tiene una ventana de compra con cuenta regresiva.",
      espera:
        "El comprador B quedó en la sala de espera, con su posición y una estimación calculada con la tasa real de admisión. Su turno vive en Redis, no en el navegador.",
      recarga:
        "B recargó la página y no perdió su lugar. Eso evita el clásico 'no recargues o pierdes tu puesto'.",
      admision:
        "A terminó de comprar, liberó su cupo y el admisor dejó pasar a B con un token firmado. Sin ese token, el gateway no lo deja reservar: no hay forma de saltarse la fila.",
    },
    screens: {
      config: "Panel admin: la fila de «Ruido Blanco» queda en 1 cupo y se vacía.",
      admitido: "Comprador A ve «Ventana de compra» con cuenta regresiva.",
      espera: "Comprador B en la sala de espera: posición y tiempo estimado.",
      recarga: "Comprador B recargó la página y sigue en la fila.",
      admision: "A ya compró; B pasa a elegir butacas.",
    },
  },
  puerta: {
    intro:
      "El día del evento. El personal usa esta app de validación con el QR de la entrada que el comprador A compró mientras B esperaba en la fila.",
    cues: {
      adelante:
        "Primera lectura: adelante. El check-in es una sola operación atómica en la base: marca la entrada como usada si y solo si no lo estaba.",
      usada:
        "Si alguien intenta entrar con la misma entrada, sale 'entrada ya usada' y la hora del primer ingreso. Ni una captura de pantalla del QR sirve dos veces.",
    },
    screens: {
      adelante: "App de puerta: «Adelante».",
      usada: "La misma entrada otra vez: «Entrada ya usada».",
    },
  },
};

/** Número estable de una escena (1–4), igual en la demo y en el PDF. */
export function sceneNumber(id: string): number {
  return Object.keys(GUION).indexOf(id) + 1;
}

/** Marca de un punto del guion: "3.2" = escena 3, punto 2. */
export function cueLabel(scene: string, cue: string): string {
  const index = Object.keys(GUION[scene]?.cues ?? {}).indexOf(cue) + 1;
  return `${sceneNumber(scene)}.${index}`;
}
