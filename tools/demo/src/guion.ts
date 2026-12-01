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
  "Esta es la plataforma de e-commerce y ticketing que diseñamos con el modelo 4+1. Todo lo que van a ver corre en servicios propios en Docker: web, gateway, identity, catálogo, fila virtual, inventario, órdenes, pagos, entradas y notificaciones, más Postgres, Redis y RabbitMQ. Lo único simulado es el adquirente bancario, Webpay. La demo la maneja un navegador automático; yo voy narrando qué pasa por dentro.";

export const CLOSING =
  "Con esto recorrimos los casos de uso y las cinco metas de calidad: disponibilidad con failover en menos de 5 segundos, 10.000 usuarios con la fila virtual, cero sobreventa con bloqueo pesimista, seguridad en capas y modificabilidad con servicios por dominio e ItemVendible. Cada decisión está trazada a un ADR en el repositorio.";

export const GUION: Record<string, SceneScript> = {
  catalogo: {
    intro:
      "Partimos por lo que ve cualquier visitante. Estas lecturas públicas son lo que más tráfico recibe en un peak, por eso el catálogo se sirve desde una caché en Redis con un TTL de segundos (ADR-02) y no golpea la base de datos.",
    cues: {
      portada:
        "La portada y la cartelera vienen del servicio de catálogo. Si mil personas abren la misma página, Postgres responde una sola vez cada pocos segundos.",
      ficha:
        "En la ficha se ven fechas, precios y disponibilidad. Ojo: este stock público puede tener unos segundos de retraso. Es un trade-off aceptado: la disponibilidad real se decide recién al reservar, en el inventario.",
      tienda:
        "Además de entradas vendemos productos. Ambos implementan la interfaz ItemVendible: un tipo nuevo se registra en el catálogo sin tocar órdenes ni pagos. Eso es la modificabilidad del ASR05.",
    },
    screens: {
      portada: "Comprador A abre la portada y la cartelera.",
      ficha: "Ficha de «Clásico de Invierno» con fechas, precios y disponibilidad.",
      tienda: "La tienda con los productos oficiales.",
    },
  },
  registro: {
    intro:
      "Ahora una persona se registra. Reemplazamos el login de Supabase por nuestro servicio identity: contraseñas con Argon2id, tokens JWT firmados con EdDSA de 15 minutos y un refresh token rotativo en cookie HttpOnly.",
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
  compra: {
    intro:
      "El caso central: comprar entradas. Acá participan casi todos los servicios, y es donde se juegan la consistencia y la seguridad del dinero.",
    cues: {
      butacas:
        "Al continuar, inventory hace un SELECT FOR UPDATE sobre estas butacas y las reserva por 10 minutos en exclusiva (ADR-03). Nadie más puede tomarlas mientras tanto.",
      pago: "Este es el formulario del adquirente, el único componente simulado. La tienda nunca ve los datos de la tarjeta. Como el email termina en @acceptme.com, el adquirente simulado va a aprobar.",
      confirmada:
        "Al volver, payments confirma con el adquirente, escribe el ledger de doble entrada y publica el evento en la misma transacción (outbox). Orders confirma la orden y marca la reserva como vendida. El checkout usa una clave de idempotencia: un doble clic no cobra dos veces.",
      correo:
        "Las entradas se emiten de forma asíncrona y llegan por correo con un QR firmado. Si el servicio de entradas tardara, la compra igual queda confirmada: eso es la consistencia eventual entre servicios.",
      "mi-cuenta": "En Mi cuenta quedan las entradas válidas con su QR y el historial de compras.",
    },
    screens: {
      butacas: "Comprador A marca dos butacas en el mapa.",
      pago: "El formulario del adquirente simulado (webpay-mock), antes de pagar.",
      confirmada: "«¡Compra confirmada!» con las entradas y sus QR.",
      correo: "Ventana Correo: llega «Tus entradas» con los QR.",
      "mi-cuenta": "«Mi cuenta» con las entradas válidas.",
    },
  },
  rechazo: {
    intro:
      "¿Qué pasa si el banco rechaza? Este comprador usa un email @rejectme.com, que el adquirente simulado siempre rechaza.",
    cues: {
      rechazado:
        "El pago fue rechazado: la orden se cancela y la reserva se libera de inmediato. El ASR03 pide liberar en menos de 500 milisegundos.",
      liberada:
        "Y en el mapa la butaca vuelve a estar libre para cualquier otra persona. Nada queda bloqueado por una compra fallida.",
    },
    screens: {
      rechazado: "Comprador B (@rejectme.com) ve «La compra no se completó».",
      liberada: "El mapa vuelve a mostrar la butaca libre.",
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
      "El día del evento. El personal usa esta app de validación con el QR de la entrada que acabamos de comprar.",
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
  reembolso: {
    intro: "Ahora el administrador gestiona devoluciones desde el panel.",
    cues: {
      "rechazo-usada":
        "Primero intenta reembolsar la orden cuyas entradas ya se usaron en la puerta, y el sistema lo impide: si devolviera la butaca a la venta, otra persona compraría un asiento que ya está ocupado.",
      reembolsada:
        "Con una orden sin usar sí se puede. Payments pide la devolución al adquirente, registra el movimiento inverso en el ledger e inventory devuelve el cupo.",
      correo: "Y el comprador recibe el aviso del reembolso por correo.",
    },
    screens: {
      "rechazo-usada": "Panel de órdenes: el reembolso de la orden usada se rechaza.",
      reembolsada: "La otra orden pasa a «Reembolsada».",
      correo: "Ventana Correo: aviso del reembolso.",
    },
  },
  seguridad: {
    intro:
      "Seguridad en capas, el ASR04. Reemplazamos la Row Level Security de Supabase por autorización explícita en el gateway y en cada servicio.",
    cues: {
      "admin-bloqueado":
        "Un comprador intenta abrir el panel de administración y no puede: el rol se verifica en el servidor, no en el navegador.",
      "tls-argon":
        "En la terminal se ve que el borde negocia TLS 1.3, y que en la base de identity las contraseñas están guardadas con Argon2id: nunca en texto plano ni con un hash rápido.",
    },
    screens: {
      "admin-bloqueado": "Comprador B intenta abrir el panel de administración.",
      "tls-argon": "Terminal: TLS 1.3 y hashes que empiezan con $argon2id$.",
    },
  },
  carga: {
    intro:
      "La meta de escalabilidad, el ASR02. Lanzamos bots reales contra el gateway: inician sesión, hacen fila, compiten por butacas y pagan, mezclando pagos aprobados y rechazados.",
    cues: {
      resultado:
        "Terminó y el simulador lo verificó solo: los admitidos nunca superaron los cupos, cero butacas vendidas dos veces, y el ledger de pagos cuadra. Con el mismo simulador medimos 10.000 usuarios en un portátil: 200 de 200 cupos, cero errores y cero sobreventas.",
    },
    screens: {
      resultado: "Terminal: «OK: 0 sobreventas, cupos respetados…»; el panel con las ventas.",
    },
    meanwhile: [
      "Cada bot es un usuario real: pasa por el gateway, el rate limiting y Argon2id como cualquiera.",
      "El panel del administrador se recarga cada 5 segundos: miren «En fila virtual» y «Comprando ahora», y cómo suben las órdenes pagadas y la ocupación.",
      "La fila limita cuántos llegan a reservar al mismo tiempo; por eso el bloqueo pesimista no se convierte en un cuello de botella.",
      "Al final se auditan el inventario y el ledger, no solo los códigos HTTP.",
    ],
  },
  failover: {
    intro:
      "Último ASR, disponibilidad: 99,9 % y failover en menos de 5 segundos sin perder sesión ni carro (ADR-01 y ADR-10). Vamos a botar de golpe componentes reales mientras el comprador sigue navegando.",
    cues: {
      resultado:
        "Todas las ventanas de corte quedaron bajo 5 segundos y el comprador nunca perdió su sesión. Los servicios no guardan estado: sesión y carro viven en Redis replicado, y Postgres tiene una réplica síncrona lista para tomar el relevo.",
    },
    screens: {
      resultado: "Terminal: el resumen con ✓ por cada componente botado.",
    },
    meanwhile: [
      "Se usa docker kill: una caída abrupta, no un apagado ordenado.",
      "Si cae una réplica del gateway, Nginx reintenta en la otra en menos de un segundo.",
      "Si cae el Redis primario, Sentinel promueve la réplica y los clientes se reconectan solos.",
      "Si cae la primaria de Postgres, un monitor confirma con la réplica y la promueve en unos 300 ms; como la réplica es síncrona, no se pierde ninguna compra confirmada.",
      "La ventana del comprador recarga su cuenta cada 2 segundos; el subtítulo cuenta cuántas recargas fallaron.",
    ],
  },
};

/** Número estable de una escena (1–11), igual en la demo y en el PDF. */
export function sceneNumber(id: string): number {
  return Object.keys(GUION).indexOf(id) + 1;
}

/** Marca de un punto del guion: "3.2" = escena 3, punto 2. */
export function cueLabel(scene: string, cue: string): string {
  const index = Object.keys(GUION[scene]?.cues ?? {}).indexOf(cue) + 1;
  return `${sceneNumber(scene)}.${index}`;
}
