# VLE notifications to WhatsApp and email

This bot checks your Moodle VLE notification inbox and the UCSC student portal results page, forwarding new notifications through independently enabled WhatsApp and email channels. WhatsApp uses `WA_GROUP_ID`; email uses `EMAIL_TO`.

```text
Moodle VLE / UCSC results → independent delivery progress → WhatsApp group and/or email inbox
```

`npm start` runs the HTTP API and the enabled notification channels. WhatsApp is on by default; email is off until you configure it. GitHub Actions is optional and is not needed for this flow.

## UCSC student portal result alerts

Set `UCSC_INDEX_NO` and `UCSC_NIC` in `.env` to your own student portal credentials. Results are checked hourly by default; adjust `RESULTS_POLL_INTERVAL_MS` if needed (minimum 60 seconds). The first successful poll saves the current results as a baseline without sending alerts. Later polls notify each enabled channel when a new result entry appears. WhatsApp and email use separate checkpoints, so a failed delivery retries without duplicating alerts to a channel that already succeeded. The results state files contain hashed identifiers, not credentials or result text.

Result alerts follow `WHATSAPP_ENABLED` and `EMAIL_ENABLED`; both can be disabled independently. The Moodle poll interval and its state files are unaffected. Keep `UCSC_NIC` private and do not commit `.env`.

## Enable Gmail alerts

Keep your existing WhatsApp and VLE settings. Add these settings to `.env`:

```dotenv
WHATSAPP_ENABLED=true
EMAIL_ENABLED=true
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=yourname@gmail.com
SMTP_PASSWORD=your_google_app_password
EMAIL_TO=yourname@gmail.com
```

`EMAIL_TO` is the receiving address; it can be different from the sending Gmail address. `EMAIL_FROM` defaults to `SMTP_USER`. Use a Google **App Password**, not your normal Google password. Google requires 2-Step Verification for App Passwords; some managed accounts and accounts with Advanced Protection do not offer them. Follow [Google's App Password instructions](https://support.google.com/accounts/answer/185833) and save the password locally in `.env`.

Verify the SMTP connection without sending email:

```bash
npm run check:email
```

Then explicitly send one test email (does not require the bot or WhatsApp to be running):

```bash
npm run test:email
```

Check the destination inbox and spam folder. An SMTP success means the server accepted the message; it does not guarantee inbox placement. Start or restart `npm start` to apply settings and begin monitoring.

| Mode | `WHATSAPP_ENABLED` | `EMAIL_ENABLED` |
| --- | --- | --- |
| Both | `true` | `true` |
| WhatsApp only (default) | `true` | `false` |
| Email only | `false` | `true` |
| Pause all delivery | `false` | `false` |

**Restart the running process after changing either switch.** A disabled channel performs no polling or sending. Email-only mode does not launch Chrome or require a linked WhatsApp session. Keep `WA_BOT_SECRET` configured: it is the shared HTTP API secret, including for the email endpoint.

Each channel has its own VLE session, polling timer and checkpoint. A failed or slow email send cannot hold up WhatsApp, and a WhatsApp startup failure, disconnection or unscanned QR cannot hold up email. The API remains running when WhatsApp fails to start. Failed deliveries retry on that channel's next poll without repeating successful deliveries on the other channel.

WhatsApp keeps the existing `POLLER_STATE_FILE`; email uses `EMAIL_STATE_FILE` (default `.moodle-state.json.email`). The first successful check for each newly enabled channel baselines existing notifications. On later restarts or re-enabling a channel, its saved checkpoint allows it to catch up on retained notifications from the time it was stopped. Pollers establish baselines as soon as the process starts, even while WhatsApp is linking. Do not delete state files during a normal restart.

## Manual email endpoint

Your existing `/moodle-notify`, `/send-group-msg`, `!id`, WhatsApp message format, and `npm run test:live` remain WhatsApp-only. To send one email through the running API:

```bash
curl -i -X POST http://localhost:3001/send-email \
  -H 'Content-Type: application/json' \
  -d '{"title":"Manual VLE test","message":"Testing email delivery.","secret":"YOUR_WA_BOT_SECRET"}'
```

The recipient always comes from `EMAIL_TO`. Responses: `200` SMTP accepted the email, `400` invalid payload, `403` wrong secret, `500` incomplete email settings, `502` SMTP failure, `503` email disabled. No email endpoint request sends a WhatsApp message.

## Resume this project

Use Node 22.12+ (or a compatible newer LTS); Google Chrome is needed only when WhatsApp is enabled. From the project directory:

1. Install the locked dependencies if needed: `PUPPETEER_SKIP_DOWNLOAD=true npm ci` (macOS/Linux). On Windows, set that environment variable in your shell before running `npm ci`.
2. Keep your existing `.env`. Only on a fresh setup, copy `.env.example` to `.env` and fill in the values.
3. Run `npm test` — automated tests use fake VLE and WhatsApp data and temporary localhost servers. The unit/integration tests simulate VLE and channel deliveries; they do not send real messages or trigger GitHub workflows.
4. Run `npm run check` — checks configuration and installed dependencies without printing credentials.
5. Run `npm run check:vle` — logs in to your actual VLE and reads the first notification page. It does not send messages, mark notifications read, or modify the poller checkpoint. Moodle may itself create a login alert.
6. Run `npm start` and leave this terminal open. If a QR appears, scan it from **WhatsApp → Settings → Linked devices → Link a device**. Wait for `WhatsApp bot is online and ready!` and `VLE baseline saved...` for each enabled channel on its first run.
7. In a second terminal, run `npm run check:bot`, then `npm run test:live`. **The live test sends one test message to the configured WhatsApp destination**, which may be a shared group. Confirm it arrives on your phone.
8. After the baseline is saved, wait for a new genuine notification in the VLE bell/inbox. It should be forwarded on the next successful poll, normally within about a minute. Allow WhatsApp notifications in your phone settings and unmute the destination chat.

Do not run `npm run poll` alongside `npm start` with Moodle configured in both processes. That starts two pollers and may duplicate notifications or compete over their checkpoint.

## Configuration

Required for the VLE → WhatsApp flow (email-only mode replaces the WhatsApp group with the SMTP settings above):

| Variable | Purpose |
| --- | --- |
| `MOODLE_URL` | Base VLE URL, e.g. `https://vle.example.edu` (include any Moodle subdirectory) |
| `MOODLE_USERNAME`, `MOODLE_PASSWORD` | Your VLE login |
| `WA_BOT_SECRET` | Shared secret used by API clients, including email; required at bot startup |
| `WA_GROUP_ID` | Destination WhatsApp group ID |

If you need a group ID, start the bot with the three `MOODLE_*` settings temporarily blank, link WhatsApp, and type `!id` in the target group. The bot replies with its ID. Put that ID in `.env`, restore the VLE settings, and restart.

Optional settings:

| Variable | Default / purpose |
| --- | --- |
| `PORT` | `3001` |
| `POLL_INTERVAL_MS` | `60000`; must be at least `1000` |
| `MOODLE_TIMEOUT_MS` | `60000`; timeout per VLE request, including redirects; range `1000`–`300000` |
| `BOT_NOTIFY_URL` | `http://localhost:PORT/moodle-notify`; used by the manual test and standalone poller |
| `WA_AUTH_PATH` | `.wwebjs_auth` in the project; saves your linked-device session |
| `POLLER_STATE_FILE` | `.moodle-state.json`; WhatsApp delivery checkpoint |
| `EMAIL_STATE_FILE` | `.moodle-state.json.email`; independent email delivery checkpoint |
| `UCSC_INDEX_NO`, `UCSC_NIC` | Credentials for the UCSC student portal results page |
| `RESULTS_POLL_INTERVAL_MS` | `600000` (ten minutes); UCSC results polling interval, minimum `60000` |
| `RESULTS_STATE_FILE` | `.ucsc-results-state.json`; channel-specific result checkpoints are stored beside it |
| `PUPPETEER_EXECUTABLE_PATH` | Platform-specific Chrome/Chromium executable |
| `ENABLE_GITHUB_DISPATCH` | `false`; set to `true` only if you also want GitHub repository dispatches |
| `GITHUB_ACCESS_TOKEN`, `GITHUB_REPO` | Used only by the optional GitHub path |

The updated bot uses the project's saved `.wwebjs_auth` directory by default. Older code used `/tmp/.wwebjs_auth`; set `WA_AUTH_PATH` explicitly if that is the session you want to reuse. An existing session folder does not prove the session is still valid.

If `check:vle` times out at `login submission / redirects`, the login may still be valid: Moodle can take several requests to complete its session check. The timeout applies to the whole redirect chain. The default is 60 seconds; for a slower connection, set `MOODLE_TIMEOUT_MS=120000` in `.env` and retry. A timeout alone does not indicate an incorrect password.

## What the tests cover

`npm test` checks login token parsing, credential encoding, failed logins, Moodle API/session errors, pagination, notification ordering, first-run baselines, duplicate suppression, ignoring login alerts, retries after failed sends, restart recovery, overlapping polls, durable state, configuration validation, API authorization, request validation, readiness reporting, delivery errors, independent email/WhatsApp failure recovery and disablement, Gmail transport settings, Chrome startup failures, and a simulated complete delivery flow.

Passing tests prove the application logic works against the tested responses. `check:vle` verifies your actual VLE connection. `check:email` verifies SMTP authentication without sending; `test:email` sends one real email. `test:live` verifies delivery through the currently linked WhatsApp session; checking your phone verifies the notification appears there.

## Delivery behavior and limitations

- On the first successful poll, existing notifications are saved as a baseline and are not sent. Even an empty inbox establishes a baseline, so its first future notification is delivered.
- Later polls send all available notifications newer than the checkpoint, oldest first. The client fetches additional pages when needed.
- Automatic `newlogin` alerts are skipped. Other notifications are retried if WhatsApp delivery fails. A failed poll is visible under its channel in logs and `/health`.
- Progress is saved after each successful delivery. Restarts resume from that checkpoint, including alerts that arrived while the bot was offline, if Moodle still retains them.
- There is a small duplicate-delivery window if the process stops after WhatsApp accepts a message but before the checkpoint is saved. Run only one poller per state file. Keep the state file when restarting.
- This reads **your Moodle popup notification inbox**, not every course page. A post must create a notification for your account; check VLE notification preferences and any relevant forum subscription. Moodle's [popup notification API](https://phpdoc.moodledev.io/4.1/d1/dc3/classmessage__popup_1_1api.html) can return nothing when notifications are disabled. SSO/MFA-only VLE login is not supported by this username/password login implementation.
- The process and its computer must stay running, awake, and online. The bot reports a WhatsApp disconnect; restart it to reconnect. For continuous service, deploy it to a machine that stays on, and persist the auth directory and both channel state files.

## HTTP API

| Method | Endpoint | Behavior |
| --- | --- | --- |
| GET | `/health` | Reports each channel separately. `200`/`ok` when all enabled channels are healthy; `200`/`degraded` when at least one works; `503` when none are healthy or all are disabled. Email readiness checks configuration and known send errors, not a fresh SMTP probe. |
| GET | `/qr` | Connection status; QR codes are displayed locally in the terminal |
| POST | `/moodle-notify` | `{ "title": "...", "message": "...", "secret": "..." }`; forwards to `WA_GROUP_ID` |
| POST | `/send-group-msg` | `{ "groupId": "...", "message": "...", "secret": "..." }` |
| POST | `/send-email` | `{ "title": "...", "message": "...", "secret": "..." }`; sends only email |

The bot no longer passes WhatsApp login QR data to a third-party image service. Use the terminal QR code.

## Optional standalone poller / GitHub path

`npm run poll` runs the same independent channels: WhatsApp posts to `BOT_NOTIFY_URL`, and email uses SMTP directly. Use it only with a separate API-only bot (no Moodle credentials in that bot's environment).

The repository-dispatch workflow is an optional second route back to the bot. If it sends to the same destination as direct delivery, enabling it produces duplicate messages. Leave `ENABLE_GITHUB_DISPATCH` unset for the normal VLE flow. `node init.js "Your message"` explicitly dispatches the workflow for manual testing. The receiving repository needs the workflow and the `WA_BOT_URL`, `WA_GROUP_ID`, and `WA_BOT_SECRET` GitHub secrets; it also needs network access to the bot API.
