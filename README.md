# Ticketera — Plataforma de e-commerce y ticketing

Proyecto de Arquitectura de Software (UDP, Sección 2).

- Guía para contribuir y reglas: [`AGENTS.md`](AGENTS.md)
- Arquitectura (4+1, ADR): [`docs/architecture`](docs/architecture/README.md) · [`docs/adr`](docs/adr/README.md) · diagramas UML del sistema implementado: [`docs/uml`](docs/uml/README.md)
- Hoja de ruta: [`roadmap.md`](roadmap.md) · pendientes de infraestructura: [`todo.md`](todo.md)

## Puesta en marcha

Requisitos: Docker con Compose. Todo el sistema (web, servicios, bases de datos, broker, correo y
borde TLS) se levanta con un solo comando y queda en **https://localhost:8443**:

```bash
docker compose -f infra/docker-compose.yml up -d --build --wait   # o: npm run infra:up
```

Para **mostrar los escenarios** (registro, sobreventa, fila virtual y validación en puerta) con el
navegador recorriéndolos solo y subtítulos en pantalla:

```bash
scripts/demo.sh             # o: npm run demo · [Enter] para empezar; [Enter] pausa y reanuda
scripts/demo.sh --present   # para presentar: se detiene en cada punto del guion y sigue con [Enter]
```

Detalle y opciones en [`tools/demo`](tools/demo/README.md).

Para desarrollar la web con recarga en caliente (Node 22.18+), con el stack anterior arriba:

```bash
npm install
cp apps/web/.env.example apps/web/.env  # la web habla con el gateway en GATEWAY_URL
npm run dev           # http://localhost:8080 (el contenedor `web` sigue sirviendo :8443)
```

Administrador de desarrollo: `admin@ticketera.local` / `admin-dev-password-123`. Los correos
(verificación, recuperación de contraseña, compra, entradas con QR, cancelaciones y reembolsos) los
envía `notifications` y en desarrollo llegan a Mailpit: http://localhost:8025. Para usar un proveedor
real basta con su API key como contraseña SMTP (ver [`services/notifications`](services/notifications/README.md)).

Para comprar: el pago se hace en el formulario del adquirente simulado (`webpay-mock`). El resultado
depende del **email del comprador** en el checkout: `@acceptme.com` aprueba, `@rejectme.com` rechaza
(otros dominios se rechazan con `UNSUPPORTED_TEST_EMAIL`). El flujo completo con redirección funciona
por `https://localhost:8443`.

| Servicio local                | Dirección                                                                   | Credenciales de desarrollo                                                                                      |
| ----------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| PostgreSQL primaria / réplica | `127.0.0.1:5432` / `:5433` (roles intercambiables tras un failover, ADR-10) | `postgres` / `postgres-dev-password`; una base y un rol por servicio (`<servicio>` / `<servicio>-dev-password`) |
| Redis primario / réplica      | `127.0.0.1:6379` / `:6380`; 3 Sentinel internos                             | contraseña `redis-dev-password`                                                                                 |
| RabbitMQ (AMQP / consola)     | `127.0.0.1:5672` / http://localhost:15672                                   | `ticketera` / `rabbitmq-dev-password`                                                                           |
| Mailpit (SMTP / bandeja)      | `127.0.0.1:1025` / http://localhost:8025                                    | —                                                                                                               |
| Nginx (borde TLS 1.3)         | https://localhost:8443 (`/` → web ×2, `/api/*` → gateway, `/scanner/`)      | certificado autofirmado                                                                                         |
| API Gateway (2 réplicas)      | http://127.0.0.1:3000 y :3001                                               | —                                                                                                               |
| webpay-mock (formulario)      | http://127.0.0.1:3005 · `/webpay/form` vía Nginx                            | API: `597055555532` / `webpay-mock-dev-secret-0123456789`                                                       |

Se sobrescriben con `infra/.env` (ver `infra/.env.example`).

## Monorepo

| Ruta                     | Contenido                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------- |
| `apps/web`               | Web del comprador y panel admin (TanStack Start, React con SSR); habla solo con el gateway        |
| `packages/commons`       | `@shared/commons`: errores, `ItemVendible`, CLP, logger, BD/outbox, eventos, Redis, servidor HTTP |
| `packages/contracts`     | `@shared/contracts`: OpenAPI y AsyncAPI                                                           |
| `services/template`      | Plantilla de servicio; `npm run new:service -- <nombre>` crea uno nuevo                           |
| `services/identity`      | Cuentas, sesiones (JWT EdDSA + refresh rotativo), roles y API admin de usuarios                   |
| `services/gateway`       | Entrada única: enrutamiento, verificación de JWT, rate limiting, CORS, request-id                 |
| `services/catalog`       | Eventos, recintos, butacas, productos (`ItemVendible`), imágenes y caché de lectura               |
| `services/queue`         | Fila virtual: sala de espera en Redis, admisor con lock de líder, token de admisión               |
| `services/inventory`     | Disponibilidad y reservas de 10 min con bloqueo pesimista (0 % sobreventa)                        |
| `services/orders`        | Carro (Redis), checkout idempotente, órdenes y promociones atómicas; orquesta la saga de compra   |
| `services/payments`      | Intentos de pago, idempotencia, ledger de doble entrada, reembolsos y conciliación                |
| `services/tickets`       | Entradas con QR firmado, historial y check-in atómico                                             |
| `services/notifications` | Correos transaccionales (Python 3.12, SMTP): cuenta, compra, entradas con QR y reembolsos         |
| `apps/scanner`           | App de validación en puerta (https://localhost:8443/scanner/)                                     |
| `services/webpay-mock`   | Adquirente simulado (único mock): API y formulario de Webpay Plus                                 |
| `tools/failover-test`    | Prueba de failover (ASR01): sondas por Nginx mientras se botan componentes                        |
| `tools/demo`             | Demo guiada con Playwright: recorre los escenarios en el navegador (`scripts/demo.sh`)            |
| `tools/queue-simulator`  | Bots que hacen fila, reservan y pagan; verifica cupos, órdenes, ledger y 0 sobreventas            |
| `infra/`                 | `docker-compose.yml`, Postgres (réplica síncrona), Nginx                                          |

| Comando                                           | Qué hace                                                                                          |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `npm run typecheck`                               | Web + todos los workspaces                                                                        |
| `npm test`                                        | Tests de todos los workspaces (integración si hay `TEST_*_URL`, ver `packages/commons/README.md`) |
| `npm run lint:backend`                            | ESLint de `packages`, `services`, `tools`, `scripts`                                              |
| `npm run build:backend`                           | Bundle de cada servicio                                                                           |
| `npm run infra:up` / `infra:down` / `infra:reset` | Levanta, detiene o borra la infraestructura local                                                 |
| `npm run simulate:queue -- --bots 10000`          | Prueba de carga: bots que hacen fila, reservan y pagan (ver `tools/queue-simulator`)              |
| `npm run test:failover -- --scenario all`         | Bota réplicas, gateway, Redis y Postgres y mide la ventana de error (ver `tools/failover-test`)   |
| `npm run infra:pg-rejoin`                         | Tras un failover de Postgres, vuelve a sumar el nodo caído como réplica                           |
