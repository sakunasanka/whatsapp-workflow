# WhatsApp Bot — GitHub Actions Notifier

A Node.js bot that sends a WhatsApp message to a group whenever a GitHub Actions workflow completes.

---

## Quick Start

### 1. Install dependencies
```bash
npm install
```

### 2. Set up environment variables
```bash
cp .env.example .env
# Edit .env and set WA_BOT_SECRET to a strong password
```

### 3. Start the bot
```bash
npm start
```

Scan the QR code with your WhatsApp. Once it says **"Bot is online and ready!"** your session is saved.

---

## Find Your Group ID

1. Start the bot and scan the QR code.
2. Add the WhatsApp number to your target group.
3. In the group, type: `!id`
4. The bot replies with the Group ID (looks like `12345678901234567890@g.us`). Save it.

---

## Deploy (Railway / Render)

1. Push this repo to GitHub.
2. Create a new project on [Railway](https://railway.app) or [Render](https://render.com) pointing to your repo.
3. Set the environment variables:
   - `WA_BOT_SECRET` — same value as your local `.env`
   - `PORT` — usually set automatically by the platform
4. **Enable persistent storage** so the `.wwebjs_auth/` session folder survives restarts.
5. Copy the public URL (e.g. `https://my-wa-bot.up.railway.app`).

---

## GitHub Secrets to Add

Go to your repo → **Settings → Secrets and variables → Actions** and add:

| Secret | Value |
|---|---|
| `WA_BOT_URL` | Your deployed bot URL |
| `WA_GROUP_ID` | The `@g.us` Group ID from above |
| `WA_BOT_SECRET` | The password from your `.env` |

---

## GitHub Actions Workflow

Copy `.github/workflows/notify-whatsapp.yml` into **your main repo** (e.g. Moodio).  
Edit the `workflows:` field to match your existing deploy workflow name.

### Manual test (curl)
```bash
curl -X POST http://localhost:3001/send-group-msg \
  -H "Content-Type: application/json" \
  -d '{"groupId":"YOURGROUP@g.us","message":"Test message!","secret":"your_password"}'
```

---

## API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/send-group-msg` | Send a message to a group |
| `GET` | `/health` | Health check |
