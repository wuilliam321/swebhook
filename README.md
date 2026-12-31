# swebhook
Financial assistant webhook server for WhatsApp and Telegram

## Running the Server
```bash
# Start ngrok tunnel
ngrok http --url=beetle-prompt-enormously.ngrok-free.app 8000

# Start the webhook server
node --env-file=.env index.js
```

## Environment Configuration
Create an `.env` file with the following variables:
```
WEBHOOK_VERIFY_TOKEN=
GRAPH_API_TOKEN=
PHONE_ID=
PORT=8000
DEBUG=false
GENERATOR_URL=http://192.168.1.26:8001
TELEGRAM_TOKEN=
TELEGRAM_TOKEN_SEPTIMODIABOUTIQUE_BOT=
PAGOMOVIL_API_URL=http://localhost:5000
INVENTORY_API_URL=http://localhost:5001
OPENAI_API_KEY=
OPENAI_EXPENSE_MODEL=gpt-4.1-mini
GOOGLE_SHEETS_SERVICE_ACCOUNT_FILE=
GEMINI_API_KEY=
GEMINI_MODEL=gemini-2.5-flash
SSH_HOST=
SSH_USER=
SSH_DEST_PATH=
IMAGE_BASE_URL=
SSH_KEY_PATH=./7dbimages.pem
SSH_PASSPHRASE=
EXPENSE_TIMEZONE=America/Caracas
FIREBASE_SERVICE_ACCOUNT_PATH=
MOCK_TELEGRAM=false
```

`TELEGRAM_TOKEN` is the default bot token. Additional bots use `TELEGRAM_TOKEN_<BOT_NAME>`; the code expects `TELEGRAM_TOKEN_SEPTIMODIABOUTIQUE_BOT` for the boutique bot. `OPENAI_EXPENSE_MODEL` and `EXPENSE_TIMEZONE` have defaults in `src/config.js`. `HISTORY_SPREADSHEET_ID` and `RODEO_SPREADSHEET_ID` are optional; omit them to use the defaults in `src/config.js` (do not leave them empty). Firebase accepts `FIREBASE_SERVICE_ACCOUNT` (service account JSON) instead of `FIREBASE_SERVICE_ACCOUNT_PATH`; without either, it looks for `service-account-firebase.json` in the repository root. Keep tokens and service account files out of version control.

## Telegram integrations

The `/telegram` webhook receives updates. Replies and photos use the Telegram Bot API (`api.telegram.org`). Commands also depend on these systems:

| System | Repository / configuration | Telegram commands and API calls |
| --- | --- | --- |
| Financial backend | [`../7db-family-financial`](../7db-family-financial), `PAGOMOVIL_API_URL` | `/pagomovil_*` calls `POST /pagomovil`; `/cierre_*` calls `POST /cierre`; `/cashea_abonos` calls `POST /bnc`; `/gasto` calls `POST /spending`; `/marcar` calls `POST /asistencia`. |
| Inventory backend | [`../7db-inventariodb`](../7db-inventariodb), `INVENTORY_API_URL` | `/consulta_codigo` calls `POST /consulta_producto`; `/deposito` calls `POST /deposito`; the legacy periods of `/report` call `POST /reporte_ventas`; `/outfit` calls `POST /outfit`. |
| OpenAI Responses API | `OPENAI_API_KEY`, optional `OPENAI_EXPENSE_MODEL` | `/gasto_history` and `/gasto_rodeo` extract structured expenses through `POST https://api.openai.com/v1/responses`. |
| Google Sheets API | `GOOGLE_SHEETS_SERVICE_ACCOUNT_FILE`, optional `HISTORY_SPREADSHEET_ID` and `RODEO_SPREADSHEET_ID` | `/gasto_history` and `/gasto_rodeo` write to the `Registro de gastos` sheet after authenticating with a Google service account. |
| Firebase Realtime Database | `FIREBASE_SERVICE_ACCOUNT` or `FIREBASE_SERVICE_ACCOUNT_PATH` | `/marcar` reads reminders from `7db-adm/reminders`; the first successful read is cached until restart. |
| Gemini, Google Sheets and image storage | `GEMINI_API_KEY`, `GOOGLE_SHEETS_SERVICE_ACCOUNT_FILE`, `SSH_*`, `IMAGE_BASE_URL` | `/solicitar_reembolso` extracts payment details from a Telegram photo, uploads the receipt and writes a reimbursement row. |

`/marcar` records `☀️ Entrada`, `🍽️ Inicia de Descanso`, `🔙 Fin de Descanso` or `🌙 Salida`. Entry asks whether the employee is opening and records `Abre: Sí/No` in the attendance notes. Exit asks whether the employee is closing and records `Cierra: Sí/No`; only a closing exit asks the Firebase reminder questions. Break marks are recorded immediately after selection.

Restart the webhook to refresh employees and reminders. Compose mounts `ATTENDANCE_DATA_DIR=/app/attendance-data` for the last successful lists and pending Telegram confirmations. Keep this volume private. Opening a new question edits the same message. Repeat `/marcar` to recover the active question. Unsubmitted sessions expire after 15 minutes of inactivity.

Deploy the financial API first. With an `operationId`, `POST /asistencia` returns 202 after committing to SQLite in the financial service's persistent data directory. The worker retries Sheets writes using the original receipt time. The bot checks `GET /asistencia/<operationId>` and updates the receipt when saved. For a delayed operation, check the financial worker logs by reference, restore Sheets access and let the worker retry. Do not enter the mark again.

In Docker Compose, this webhook uses the external `7db-family` network and connects to `pagomovil-api:5000` and `inventariodb-api:5001`; start the services from their sibling repositories separately. The Compose file mounts `service-account-firebase.json` and `service-account-credentials.json` from this repository. Set `GOOGLE_SHEETS_SERVICE_ACCOUNT_FILE` to the path of the latter inside the container if using it for structured expenses. Local URLs in the example above apply only when those APIs run on the host.

`/solicitar_reembolso` uses spreadsheet `1xIlDWHmxH4T53UTbYcAs-I1pdTeKY7nDQNyE8bOKKnk` by default; override with `REIMBURSEMENTS_SPREADSHEET_ID`. Share it with the Google service account. The command reads allowed motives from `Cuentas!E:E`, accounts from `Cuentas!K:K` and employees from `Cuentas!M:M`, defaulting to `BS Pago Movil` for the account. `/marcar` also uses the employees from `Cuentas!M:M`. The employee list is cached until restart. Motives, accounts, the K1:L1 header checks and the Reembolsos tab ID are cached for 24 hours. As soon as the receipt is uploaded, it asks who registered the expense with a Telegram keyboard, removes the keyboard after selection and continues processing the image. Each completed request reads `Reembolsos!A2:C` to find the next row without a date, then writes only its date (`DD/MM/YYYY`), amount, motive, account, description, receipt URL and employee in `Reembolsos!A:L`. Existing values and formulas in B, C, H, I and J remain intact; USD amount goes in C only when C is empty. K stores the URL and L stores the employee. It creates the `Comprobante` and `Empleada(o)` headers in K1:L1 if empty. The service account also needs edit access to the sheet.

Receipt uploads follow the storage layout of [`../7db-images-admin`](../7db-images-admin): files go to `${SSH_DEST_PATH}/reembolsos/` and their public URLs use `${IMAGE_BASE_URL}/reembolsos/`. Set `SSH_HOST`, `SSH_USER`, `SSH_DEST_PATH`, `IMAGE_BASE_URL` and either `SSH_KEY_PATH` or `SSH_PRIVATE_KEY`. Set `SSH_PASSPHRASE` when the key is encrypted. Docker Compose mounts `../7db-images-admin/7dbimages.pem` at `/app/7dbimages.pem`; set `SSH_KEY_PATH=/app/7dbimages.pem` there. Anyone with a receipt URL can view its image.

WhatsApp uses Meta Graph API with `GRAPH_API_TOKEN`, `PHONE_ID` and `WEBHOOK_VERIFY_TOKEN`. Its `/webhook` handler also calls `POST /generate` at `GENERATOR_URL`; a matching service exists in [`../signed-url-generator`](../signed-url-generator). The separate `/chat` handler invokes a Python script at a hard-coded path outside this repository.

## Project Structure
- `index.js`: Entry point of the application.
- `src/app.js`: Express application setup and route handlers.
- `src/config.js`: Configuration and environment variable management.
- `src/logger.js`: Logging setup.
- `src/utils.js`: Utility functions.
- `src/state.js`: Chat state management.
- `src/queue.js`: Command queue processing logic.
- `src/api/`: API clients for external services (Telegram, Spending, Inventory, PagoMóvil).
- `src/outfit.js`: Outfit generation logic.

## Supported Commands

### Telegram Commands

- `/confirmar_cupon` - Canjear un cupón de `Cupones` mediante código y teléfono venezolano o internacional. Acepta el código con o sin `SDB-`, muestra el descuento (porcentaje o USD) y exige confirmación mediante botón. `/cancelar` termina el flujo en cualquier paso.

  Usa `COUPONS_SPREADSHEET_ID`, opcional, con valor predeterminado `14emKnCtKU3emEEo1Vpdjyubvqw415JejY6fNK5uSIVk`; comparte el archivo con la cuenta de servicio de Google Sheets existente. Requiere encabezados exactos en A:I: `FECHA_CREACION`, `CUPON`, `TIPO`, `VALOR`, `CLIENTE`, `USADO`, `FECHA_USO`, `FECHA_VENCIMIENTO`, `AUTORIZADO_POR`. El teléfono en E debe conservar el cero inicial como texto. La combinación código + teléfono debe ser única; un código puede pertenecer a distintos teléfonos. El vencimiento es inclusivo y la zona horaria del canje es siempre `America/Caracas`.

  Actualiza únicamente F (`SI`), G (fecha y hora) e I (ID de Telegram). La instancia de Firebase existente mantiene reservas persistentes en `7db-adm/couponRedemptions` para impedir canjes simultáneos entre procesos. Ante una escritura incierta, verifica la planilla y conserva la reserva si no puede confirmar el resultado. Una reserva pendiente después de un fallo requiere revisión manual de Sheets y Firebase antes de liberarse; reiniciar el contenedor no la elimina. No debe restaurarse un cupón usado borrando solo F:G e I. Las reservas coordinan las instancias del bot; no bloquean ediciones manuales concurrentes de Sheets. El control global de usuarios autorizados queda pendiente por decisión del usuario.

  Los teléfonos venezolanos mantienen los formatos existentes: `04240001122`, `+584240001122` y `584240001122` se normalizan a `04240001122`. Para otros países se exige código de país, con o sin `+`: `51930929572` y `+51930929572` se normalizan a `+51930929572`. Espacios, guiones y paréntesis se eliminan. Se validan las reglas de numeración de cada país con `libphonenumber-js/max`, sin consultar servicios externos ni comprobar que la línea esté activa. No se asigna un país predeterminado a números locales extranjeros.

  La misma normalización se aplica a Telegram y a la columna E, tanto al consultar como al verificar una escritura incierta. Los internacionales en E pueden ser texto o números completos con código de país; los venezolanos locales deben conservar su cero inicial. No se reescribe E. Dos filas con el mismo cupón y teléfonos equivalentes se consideran duplicadas y bloquean el canje. Las reservas usan siempre el teléfono normalizado, conservando las claves anteriores de Firebase y el bloqueo entre representaciones con y sin `+`.

  Cada reserva nueva incluye `code` (cupón), `phone` (teléfono normalizado del cliente: local venezolano con cero inicial o internacional con `+`), `status`, `userId` (operador de Telegram), `createdAt` (milisegundos Unix) y `operationId`. La clave del nodo sigue siendo un hash de archivo + cupón + teléfono. Los registros anteriores no reciben estos campos nuevos automáticamente.

  Después de guardar el canje, la reserva pasa de `pending` a `saved`. Si el intento falla antes de iniciar la escritura, se libera la reserva. Ambas transacciones admiten una lectura local inicial `null` de Firebase y verifican que la reserva pertenezca a la misma operación; una finalización abortada se registra como `coupon_claim_finalize_failed`. Un registro antiguo que quedó `pending` pese a un canje confirmado requiere conciliación con Sheets; no se corrige automáticamente al desplegar.

  Para liberar manualmente un bloqueo pendiente:

  1. Espera a que termine el intento original; no liberes una reserva mientras pueda seguir escribiendo en Sheets.
  2. En Firebase Realtime Database, abre `7db-adm/couponRedemptions` y localiza el nodo por `code` y `phone`.
  3. Comprueba que tenga `status = pending` y que la pareja exacta en `Cupones` sea única, con F `NO`, G vacía e I vacía. Si figura como usado, tiene auditoría, está duplicado o el resultado sigue siendo incierto, no lo liberes.
  4. Guarda una copia del registro y elimina únicamente ese nodo hijo completo, identificado por su hash. No elimines `couponRedemptions`, ni cambies solo `status`; cualquier reserva existente bloquea el canje.
  5. Inicia de nuevo `/confirmar_cupon`. El bot volverá a validar los datos antes de permitir el canje.

- `/gasto` - Record an expense
  - Usage: Type `/gasto` then follow the prompts
  - Supports:
    - **Text**: e.g., "100 for lunch".
    - **Voice Notes**: Description inferred from audio.
    - **Photos**:
      - With caption: Processed immediately.
      - Without caption: Bot will ask you to send the text (amount/description).

- `/report` - Reportes comerciales y reportes financieros existentes
  - Escribe `/report` y toca el período, como **Hoy**, **Semana actual** o **Mes pasado**. **Semana pasada** abre el reporte financiero existente.
  - Para abrir el desglose, toca **Ver detalle** y luego el período comercial.
  - Los reportes comerciales comparten una captura diaria de Sheets con `GOOGLE_SHEETS_SERVICE_ACCOUNT_FILE`. Compose conserva `REPORT_CACHE_DIR` en el volumen `sales-report-cache`, incluido un registro de display por fecha observada. Toca **Actualizar captura** y luego el período para renovar la captura. `GEMINI_API_KEY` habilita la priorización de señales y acciones. Si el modelo falla, se conserva la selección del servidor. Ver [plan.md](plan.md).

- `/consulta_codigo` - Look up product information
  - Usage: Type `/consulta_codigo` then enter a product code
  - Example: When prompted, enter "ABC123"

- `/pagomovil_wuilliam` - Check Wuilliam's PagoMóvil transactions

- `/pagomovil_gilza` - Check Gilza's PagoMóvil transactions

- `/solicitar_reembolso` - Request a reimbursement: attach a payment receipt photo, then supply any missing date, amount or motive. The bot confirms after saving the sheet row.

### Telegram cURL Examples

Here are some `curl` examples to simulate Telegram messages to your webhook endpoint. Replace `http://localhost:8000` with your actual server address (e.g., your ngrok URL).

#### `/gasto` (Record an expense)

This is a two-step command.

1.  **Initiate the command:**
    ```sh
    curl --location 'http://localhost:8000/telegram' \
    --header 'Content-Type: application/json' \
    --data 
    {
        "message": {
            "chat": { "id": 12345, "type": "private" },
            "text": "/gasto"
        }
    }
    ```

2.  **Provide expense details:**
    The bot will ask `💰 ¿Cuánto gastaste y en qué?`. You reply with the details.
    ```sh
    curl --location 'http://localhost:8000/telegram' \
    --header 'Content-Type: application/json' \
    --data 
    {
        "message": {
            "from": { "id": 98765 },
            "chat": { "id": 12345, "type": "private" },
            "text": "100 for lunch"
        }
    }
    ```

3.  **Provide expense details (Voice/Media):**
    Alternatively, you can send a voice note or photo.
    ```sh
    curl --location 'http://localhost:8000/telegram' \
    --header 'Content-Type: application/json' \
    --data 
    {
        "message": {
            "from": { "id": 98765 },
            "chat": { "id": 12345, "type": "private" },
            "voice": { "file_id": "AgACAgEAAxkBAA..." }
        }
    }
    ```

#### `/report` (Generate a report)

This is a two-step command.

1.  **Initiate the command:**
    ```sh
    curl --location 'http://localhost:8000/telegram' \
    --header 'Content-Type: application/json' \
    --data 
    {
        "message": {
            "chat": { "id": 12345, "type": "private" },
            "text": "/report"
        }
    }
    ```

2.  **Select a period:** Tap the report button in Telegram. Use **Ver detalle** or **Actualizar captura** first to change the report mode.

#### `/consulta_codigo` (Look up product)

This is a two-step command.

1.  **Initiate the command (private chat):**
    ```sh
    curl --location 'http://localhost:8000/telegram' \
    --header 'Content-Type: application/json' \
    --data 
    {
        "message": {
            "chat": { "id": 12345, "type": "private" },
            "text": "/consulta_codigo"
        }
    }
    ```

2.  **Provide the product code:**
    The bot will ask for the code. You reply with it.
    ```sh
    curl --location 'http://localhost:8000/telegram' \
    --header 'Content-Type: application/json' \
    --data 
    {
        "message": {
            "chat": { "id": 12345, "type": "private" },
            "text": "ABC123"
        }
    }
    ```

#### `/consulta_codigo` (in a Group Chat)

In group chats, you should specify the bot's name.

1.  **Initiate the command:**
    ```sh
    # Note the @botname and the negative chat id for groups
    curl --location 'http://localhost:8000/telegram' \
    --header 'Content-Type: application/json' \
    --data 
    {
        "message": {
            "chat": { "id": -12345, "type": "group" },
            "text": "/consulta_codigo@septimodiaboutique_bot"
        }
    }
    ```

2.  **Provide the product code:**
    ```sh
    curl --location 'http://localhost:8000/telegram' \
    --header 'Content-Type: application/json' \
    --data 
    {
        "message": {
            "chat": { "id": -12345, "type": "group" },
            "text": "XYZ789"
        }
    }
    ```

#### `/pagomovil` (Check transactions)

This is a single-step command.

-   **Check Wuilliam's account:**
    ```sh
    curl --location 'http://localhost:8000/telegram' \
    --header 'Content-Type: application/json' \
    --data 
    {
        "message": {
            "chat": { "id": 12345, "type": "private" },
            "text": "/pagomovil_wuilliam"
        }
    }
    ```

-   **Check Gilza's account:**
    ```sh
    curl --location 'http://localhost:8000/telegram' \
    --header 'Content-Type: application/json' \
    --data 
    {
        "message": {
            "chat": { "id": 12345, "type": "private" },
            "text": "/pagomovil_gilza"
        }
    }
    ```

## Set My Commands

```sh
curl --location 'https://api.telegram.org/bot<TOKEN>/setMyCommands' \
--header 'Content-Type: application/json' \
--data 
{
    "commands": [
        {
            "command": "pagomovil_wuilliam_bot",
            "description": "Wuilliam PagoMovil"
        },
        {
            "command": "pagomovil_gilza_bot",
            "description": "Gilza PagoMovil"
        },
        {
            "command": "consulta_codigo_bot",
            "description": "Consultar codigo"
        },
        {
            "command": "solicitar_reembolso",
            "description": "Solicitar reembolso con comprobante"
        }
    ],
    "scope": {
        "type": "all_group_chats"
    }
}
```
