# demo — recorrido guiado de los escenarios

Un solo comando levanta el sistema y abre el navegador (Playwright, visible) para recorrer cuatro
escenarios con subtítulos en pantalla. Cada actor tiene su propia ventana y sesión (comprador A,
comprador B, admin, correo y puerta), y las ventanas se acomodan lado a lado cuando dos actores
compiten. La terminal muestra una línea por acción y al final un resumen con ✔ / ✘.

```bash
scripts/demo.sh             # o: npm run demo
scripts/demo.sh --present   # para presentar: se detiene en cada punto del guion y sigue con [Enter]
```

## Inicio, pausa y cierre con [Enter]

1. **Inicio:** el script levanta todo, abre el navegador en la portada y espera **[Enter]** para
   empezar. Así puedes dejar todo listo antes de presentar.
2. **Pausa:** durante la demo, **[Enter]** la pausa al terminar el paso en curso; el navegador queda
   abierto tal cual (puedes mostrar la web a mano) y otro **[Enter]** la reanuda. En modo presentador,
   el [Enter] en una marca ⏸ avanza como siempre; si la demo está en movimiento, la pausa.
3. **Cierre:** al terminar, las ventanas siguen abiertas hasta presionar **[Enter]**.

Mientras está en pausa, el sistema sigue corriendo: las reservas y la ventana de compra de la fila
vencen igual (10 min). Si navegas a mano en una ventana, vuelve a dejarla donde estaba antes de
reanudar, porque la demo continúa desde esa página.

Requisitos: Docker con Compose, Node 22.18+ y bash (macOS, Linux o WSL en Windows). La primera vez
el script instala dependencias, descarga Chromium para Playwright y construye las imágenes, así que
tarda varios minutos; las siguientes veces arranca en segundos.

## Escenas

| #   | Escena       | Qué se ve                                                                                        | Requisito / ADR     |
| --- | ------------ | ------------------------------------------------------------------------------------------------ | ------------------- |
| 1   | `registro`   | A se registra, llega el correo de verificación a Mailpit y abre el enlace; B también se registra | RF01–02, ADR-04     |
| 2   | `sobreventa` | A y B reservan **la misma butaca a la vez**: solo uno la obtiene                                 | ASR03, ADR-03       |
| 3   | `fila`       | El admin deja 1 cupo; A entra, B espera (y recarga sin perder el turno); A compra y B pasa       | RF16, ASR02, ADR-06 |
| 4   | `puerta`     | La entrada que A compró en la fila: primera lectura «Adelante», segunda «Entrada ya usada»       | RF15                |

Si pides una escena que necesita otra (p. ej. `puerta` necesita la compra de la `fila`, que a su vez
necesita las cuentas del `registro`), la otra se agrega sola.

## Opciones

Las de `scripts/demo.sh` controlan el stack; el resto se pasa a la demo.

| Opción                   | Por defecto           | Descripción                                                                  |
| ------------------------ | --------------------- | ---------------------------------------------------------------------------- |
| `--no-up` / `--no-build` | levanta y reconstruye | Usa el stack ya arriba / levanta sin reconstruir imágenes                    |
| `--reset` / `--down`     | no                    | Borra los datos (y las cuentas de prueba guardadas) antes / baja al terminar |
| `--present`              | no                    | Modo presentador: se detiene en cada punto del guion y sigue con **[Enter]** |
| `--step`                 | no                    | Espera [Enter] solo antes de cada escena                                     |
| `--only` / `--skip`      | todas                 | Lista de escenas separadas por coma; `--list` las muestra                    |
| `--pace`                 | `1`                   | Multiplica las pausas (`0.5` más rápido, `2` más lento, `0` sin pausas)      |
| `--slowmo`               | `200`                 | Milisegundos entre cada acción del navegador                                 |
| `--no-wait`              | no                    | Sin la espera de [Enter] al inicio y al final (corre de corrido)             |
| `--headless`             | no                    | Sin ventanas ni esperas (para comprobar que todo pasa)                       |

```bash
scripts/demo.sh --present                  # presentación en vivo, a tu ritmo
scripts/demo.sh --pace 1.5                 # automático, con pausas más largas para narrar
scripts/demo.sh --no-up --only fila,puerta # repetir dos escenas con el stack ya arriba
scripts/demo.sh --no-up --pace 0 --slowmo 0 --headless  # chequeo rápido
```

## Presentar con el guion

El guion está en [`guion.pdf`](guion.pdf): qué decir en cada momento, numerado igual que las pausas
de la demo, con lo que el público ve en pantalla en cada punto. Con `scripts/demo.sh --present` la
demo se detiene en cada punto y la terminal muestra solo la marca (`⏸ 3.2  [Enter]`): dices el punto
3.2 del PDF y presionas [Enter] para que siga.

Sin `--present`, la demo no se detiene: hace pausas en silencio del largo de cada texto del guion
(escaladas por `--pace`), así que también se puede narrar sobre la marcha.

El texto vive en [`src/guion.ts`](src/guion.ts). Si lo cambias, regenera el PDF:

```bash
npm run guion -w @tools/demo
```

## Notas

- Cada corrida crea dos cuentas nuevas (`demo-<id>-a@acceptme.com` y `demo-<id>-b@acceptme.com`). El
  gateway permite 5 registros por IP cada 10 minutos: si repites la demo muchas veces seguidas, la
  escena de registro lo muestra en pantalla y continúa con las cuentas de la corrida anterior
  (guardadas en `tools/demo/.data/`, ignorado por git).
- La escena `fila` deja la fila de _Ruido Blanco_ en 150 cupos al terminar, como en los datos de
  demostración.
- Si una escena falla, las que dependen de ella se omiten con el motivo y se guardan capturas de todas
  las ventanas en `tools/demo/.data/fallas/`.
- Las ventanas se acomodan con el protocolo de Chromium; si tu gestor de ventanas no lo permite,
  quedan donde las abra el sistema y la demo sigue igual.
- La prueba de carga y la de failover siguen disponibles por separado: `npm run simulate:queue` y
  `npm run test:failover` (ver `tools/queue-simulator` y `tools/failover-test`).
