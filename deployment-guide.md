# 🚀 Deploy Moodle Bot to Azure VM — Step by Step

> [!IMPORTANT]
> Since you have `WHATSAPP_ENABLED=false` (email-only), this is straightforward — no Chrome/QR headaches.

---

## Step 1 — Connect to Your VM

```bash
ssh <your-username>@<your-vm-public-ip>
```

If you set up SSH keys during VM creation, it connects directly. Otherwise use the password you chose.

---

## Step 2 — Install Node.js

```bash
# Update packages
sudo apt update && sudo apt upgrade -y

# Install Node.js 20
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs

# Verify
node -v    # should show v20.x
npm -v
```

---

## Step 3 — Upload Your Project

### Option A: Clone from GitHub (recommended)

```bash
git clone https://github.com/sakunasanka/whatsapp-workflow.git
cd whatsapp-workflow
```

### Option B: Copy from your Mac using SCP

```bash
# Run this FROM YOUR MAC (not the VM):
scp -r "/Volumes/Third Year/whatsapp_bot" <your-username>@<your-vm-public-ip>:~/whatsapp-workflow
```

Then on the VM:
```bash
cd ~/whatsapp-workflow
```

---

## Step 4 — Install Dependencies

```bash
npm install
```

---

## Step 5 — Create the `.env` File

```bash
nano .env
```

Paste your config (adjust as needed):

```env
WA_BOT_SECRET=sdjkhgfcksufgsvdh
PORT=3001
WA_GROUP_ID=120363426614005127@g.us

MOODLE_URL=https://ugvle.ucsc.cmb.ac.lk
MOODLE_USERNAME=2022cs118
MOODLE_PASSWORD=your_password_here

POLL_INTERVAL_MS=600000

WHATSAPP_ENABLED=false
EMAIL_ENABLED=true

SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=sakunasanka@gmail.com
SMTP_PASSWORD=your_app_password_here
EMAIL_TO=2022cs118@stu.ucsc.cmb.ac.lk
```

Save: `Ctrl+O`, `Enter`, `Ctrl+X`

> [!CAUTION]
> Don't copy your `.env` directly via `scp` — it contains sensitive credentials. Create it manually on the VM.

---

## Step 6 — Test It Works

```bash
npm start
```

You should see:
```
API listening on port 3001
Channels: WhatsApp disabled, email enabled.
```

Wait for a poll cycle. If you see `VLE baseline saved`, it's working. Press `Ctrl+C` to stop.

---

## Step 7 — Run Permanently with systemd

This makes the bot **start automatically on boot** and **restart if it crashes**.

```bash
sudo nano /etc/systemd/system/moodle-bot.service
```

Paste this:

```ini
[Unit]
Description=Moodle VLE Notification Bot
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=<your-username>
WorkingDirectory=/home/<your-username>/whatsapp-workflow
ExecStart=/usr/bin/node index.js
Restart=always
RestartSec=10
Environment=NODE_ENV=production

# Security hardening
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/home/<your-username>/whatsapp-workflow

[Install]
WantedBy=multi-user.target
```

> [!IMPORTANT]
> Replace `<your-username>` with your actual Azure VM username (e.g., `azureuser`).

Save and enable:

```bash
sudo systemctl daemon-reload
sudo systemctl enable moodle-bot    # start on boot
sudo systemctl start moodle-bot     # start now
```

---

## Step 8 — Verify It's Running

```bash
# Check status
sudo systemctl status moodle-bot

# View live logs
sudo journalctl -u moodle-bot -f

# Check health endpoint
curl http://localhost:3001/health
```

---

## Useful Commands (bookmark these)

| Command | What it does |
|---|---|
| `sudo systemctl status moodle-bot` | Check if bot is running |
| `sudo systemctl restart moodle-bot` | Restart after `.env` changes |
| `sudo systemctl stop moodle-bot` | Stop the bot |
| `sudo journalctl -u moodle-bot -f` | Live log tail |
| `sudo journalctl -u moodle-bot --since "1 hour ago"` | Recent logs |

---

## Optional: Open Port 3001 (for remote health checks)

If you want to check `/health` from outside the VM:

1. In **Azure Portal** → your VM → **Networking** → **Add inbound port rule**
2. Destination port: `3001`, Protocol: TCP, Action: Allow

Then from anywhere:
```bash
curl http://<your-vm-public-ip>:3001/health
```

> [!WARNING]
> The `/send-group-msg` and `/moodle-notify` endpoints are protected by your `WA_BOT_SECRET`, but exposing port 3001 publicly is still optional. Skip this if you don't need remote access.

---

## Summary

After completing all steps, your bot will:
- ✅ Poll Moodle every 10 minutes
- ✅ Forward new notifications to your email
- ✅ Auto-restart on crash or VM reboot
- ✅ Run 24/7 without your laptop
