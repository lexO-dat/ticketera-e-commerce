# demo — recorrido guiado de todos los escenarios

Un solo comando levanta el sistema y abre el navegador (Playwright, visible) para recorrer cada
escenario de la arquitectura con subtítulos en pantalla. Cada actor tiene su propia ventana y sesión
(comprador A, comprador B, admin, correo, puerta), y las ventanas se acomodan lado a lado cuando dos
actores compiten. La terminal narra cada paso y al final muestra un resumen con ✔ / ✘.

```bash
scripts/demo.sh          # o: npm run demo
```

Requisitos: Docker con Compose, Node 22.18+ y bash (macOS, Linux o WSL en Windows). La primera vez
el script instala dependencias, descarga Chromium para Playwright y construye las imágenes, así que
tarda varios minutos; las siguientes veces arranca en segundos.

## Escenas

| Escena       | Qué se ve                                                                                  | Requisito / ADR       |
| ------------ | ------------------------------------------------------------------------------------------ | --------------------- |
| `catalogo`   | Portada, cartelera, ficha del evento y tienda                                              | RF03–05, RF14, ADR-02 |
| `registro`   | Registro, correo de verificación en Mailpit y enlace verificado                            | RF01–02, ADR-04       |
| `compra`     | Butacas → carro → checkout → formulario de webpay-mock → orden confirmada → QR y correo    | RF06–12, ADR-03, 07   |
| `rechazo`    | Pago con `@rejectme.com` rechazado y butaca liberada en el mapa                            | RF09, ASR03           |
| `sobreventa` | A y B reservan **la misma butaca a la vez**: solo uno la obtiene                           | ASR03, ADR-03         |
| `fila`       | El admin deja 1 cupo; A entra, B espera (y recarga sin perder el turno); A compra y B pasa | RF16, ASR02, ADR-06   |
| `puerta`     | App de puerta: primera lectura "Adelante", segunda "Entrada ya usada"                      | RF15                  |
| `reembolso`  | Reembolso rechazado si las entradas ya se usaron; reembolso de otra orden y su correo      | payments, ledger      |
| `seguridad`  | Un comprador no entra al panel; TLS 1.3 en el borde; hashes Argon2id en la base            | ASR04, ADR-04         |
| `carga`      | `tools/queue-simulator` en vivo: bots hacen fila, reservan y pagan; el panel se actualiza  | ASR02, ASR03          |
| `failover`   | `tools/failover-test` bota gateway, Redis y Postgres mientras el comprador sigue navegando | ASR01, ADR-01, ADR-10 |

Si pides una escena que necesita otra (p. ej. `puerta` necesita una compra), la otra se agrega sola.

## Opciones

Las de `scripts/demo.sh` controlan el stack; el resto se pasa a la demo.

| Opción                          | Por defecto              | Descripción                                                                  |
| ------------------------------- | ------------------------ | ---------------------------------------------------------------------------- |
| `--no-up` / `--no-build`        | levanta y reconstruye    | Usa el stack ya arriba / levanta sin reconstruir imágenes                    |
| `--reset` / `--down`            | no                       | Borra los datos antes / baja el stack al terminar                            |
| `--present`                     | no                       | Modo presentador: se detiene en cada punto del guion y sigue con **[Enter]** |
| `--step`                        | no                       | Espera [Enter] solo antes de cada escena                                     |
| `--only` / `--skip`             | todas                    | Lista de escenas separadas por coma; `--list` las muestra                    |
| `--pace`                        | `1`                      | Multiplica las pausas de narración (`0.5` más rápido, `2` más lento)         |
| `--slowmo`                      | `200`                    | Milisegundos entre cada acción del navegador                                 |
| `--bots` / `--slots` / `--ramp` | `300` / `30` / `20` s    | Tamaño de la escena `carga`                                                  |
| `--failover`                    | `gateway,redis,postgres` | Escenarios de failover (`all` para todos)                                    |
| `--keep-open`                   | no                       | Deja las ventanas abiertas al final hasta presionar [Enter]                  |
| `--headless`                    | no                       | Sin ventanas (para CI o para comprobar que todo pasa)                        |

```bash
scripts/demo.sh --present                  # presentación en vivo, a tu ritmo
scripts/demo.sh --no-up --only fila,puerta # repetir dos escenas con el stack ya arriba
scripts/demo.sh --no-up --skip carga,failover --pace 0 --slowmo 0 --headless  # chequeo rápido
```

## Presentar con el guion

El guion está en [`guion.pdf`](guion.pdf): qué decir en cada momento, numerado igual que las pausas
de la demo, con lo que el público ve en pantalla en cada punto. Con `scripts/demo.sh --present` la
demo se detiene en cada punto y la terminal muestra solo la marca (`⏸ 3.2  [Enter]`): dices el punto
3.2 del PDF y presionas [Enter] para que siga. Las escenas de carga y failover corren solas uno o dos
minutos; para esos tramos el PDF trae temas de «Mientras corre».

Sin `--present`, la demo no se detiene: hace pausas en silencio del largo de cada texto del guion
(escaladas por `--pace`), así que también se puede narrar sobre la marcha.

El texto vive en [`src/guion.ts`](src/guion.ts). Si lo cambias, regenera el PDF:

```bash
npm run guion -w @tools/demo
```

## Notas

- Cada corrida crea cuentas nuevas (`demo-<id>-a@acceptme.com` y `demo-<id>-b@rejectme.com`). El
  gateway permite 5 registros por IP cada 10 minutos: si repites la demo muchas veces seguidas, la
  escena de registro lo muestra en pantalla y continúa con las cuentas de la corrida anterior
  (guardadas en `tools/demo/.data/`, ignorado por git).
- La escena `fila` deja la fila de _Ruido Blanco_ en 150 cupos al terminar, como en los datos de
  demostración.
- La escena `failover` bota contenedores de verdad (`docker kill`) y los recupera; tras botar
  Postgres, la antigua primaria vuelve como réplica (`npm run infra:pg-rejoin`).
- Las ventanas se acomodan con el protocolo de Chromium; si tu gestor de ventanas no lo permite,
  quedan donde las abra el sistema y la demo sigue igual.
