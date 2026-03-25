require('dotenv').config();
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const express = require('express');

const app = express();
app.use(express.json());

// ─────────────────────────────────────────────
//  WhatsApp Client Setup
// ─────────────────────────────────────────────
// Detect system Chrome path (used when PUPPETEER_SKIP_DOWNLOAD=true)
function getChromePath() {
    if (process.env.PUPPETEER_EXECUTABLE_PATH) return process.env.PUPPETEER_EXECUTABLE_PATH;
    const { platform } = process;
    if (platform === 'darwin') return '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    if (platform === 'win32') return 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
    // Linux (Railway, Render, etc.)
    return '/usr/bin/google-chrome-stable';
}

const client = new Client({
    authStrategy: new LocalAuth(), // Persists session across restarts
    puppeteer: {
        executablePath: getChromePath(),
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
    },
});

// Print QR code in terminal on first run (scan with WhatsApp)
client.on('qr', (qr) => {
    console.log('\n📱  Scan this QR code with your WhatsApp:');
    qrcode.generate(qr, { small: true });
});

client.on('ready', () => {
    console.log('✅  WhatsApp bot is online and ready!');
});

client.on('auth_failure', (msg) => {
    console.error('❌  Authentication failed:', msg);
});

client.on('disconnected', (reason) => {
    console.warn('⚠️  Bot disconnected:', reason);
});

// ─────────────────────────────────────────────
//  Helper: find Group ID by typing !id in a group
// ─────────────────────────────────────────────
client.on('message_create', async (msg) => {
    if (msg.body === '!id') {
        const chat = await msg.getChat();
        if (chat.isGroup) {
            const groupId = chat.id._serialized;
            console.log(`📋  Group ID: ${groupId}`);
            await client.sendMessage(msg.from, `📋 *Group ID:* \`${groupId}\``);
        }
    }
});

// ─────────────────────────────────────────────
//  Express API
// ─────────────────────────────────────────────

/**
 * POST /send-group-msg
 * Body: { groupId, message, secret }
 *
 * Called by GitHub Actions to send a message to the WhatsApp group.
 */
app.post('/send-group-msg', async (req, res) => {
    const { groupId, message, secret } = req.body;

    // Validate required fields
    if (!groupId || !message || !secret) {
        return res.status(400).json({ error: 'groupId, message, and secret are required.' });
    }

    // Security check — must match WA_BOT_SECRET env variable
    if (secret !== process.env.WA_BOT_SECRET) {
        console.warn('🚫  Unauthorized request attempt');
        return res.status(403).json({ error: 'Unauthorized' });
    }

    // Ensure the bot is connected before sending
    if (!client.info) {
        return res.status(503).json({ error: 'WhatsApp client is not ready yet. Try again shortly.' });
    }

    try {
        await client.sendMessage(groupId, message);
        console.log(`📨  Message sent to ${groupId}`);
        return res.json({ status: 'success', sentTo: groupId });
    } catch (err) {
        console.error('❌  Failed to send message:', err.message);
        return res.status(500).json({ error: err.message });
    }
});

// Health check endpoint (useful for Railway / Render uptime probes)
app.get('/health', (_req, res) => res.json({ status: 'ok' }));

/**
 * POST /moodle-notify
 * Body: { title, message, secret }
 *
 * Called by the Tampermonkey browser script when a new Moodle notification arrives.
 * Sends to the group defined in WA_GROUP_ID env variable.
 */
app.post('/moodle-notify', async (req, res) => {
    const { title, message, secret } = req.body;

    if (secret !== process.env.WA_BOT_SECRET) {
        console.warn('🚫  Unauthorized moodle-notify attempt');
        return res.status(403).json({ error: 'Unauthorized' });
    }

    const groupId = process.env.WA_GROUP_ID;
    if (!groupId) {
        return res.status(500).json({ error: 'WA_GROUP_ID not set in environment.' });
    }

    if (!client.info) {
        return res.status(503).json({ error: 'WhatsApp client not ready yet.' });
    }

    const text = `🔔 *New Moodle Notification*\n\n*${title}*\n${message || ''}`;
    try {
        await client.sendMessage(groupId, text);
        console.log(`📨  Moodle notification forwarded: ${title}`);
        return res.json({ status: 'success' });
    } catch (err) {
        console.error('❌  Failed to forward notification:', err.message);
        return res.status(500).json({ error: err.message });
    }
});

// ─────────────────────────────────────────────
//  Start
// ─────────────────────────────────────────────
const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`🚀  API server listening on port ${PORT}`));

client.initialize();
