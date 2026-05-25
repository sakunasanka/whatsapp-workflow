require('dotenv').config();
const https   = require('https');
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode  = require('qrcode-terminal');
const express = require('express');
const axios   = require('axios');
const { wrapper }   = require('axios-cookiejar-support');
const { CookieJar } = require('tough-cookie');

const app = express();
app.use(express.json());

// ─────────────────────────────────────────────
//  Config
// ─────────────────────────────────────────────
const WA_GROUP_ID    = process.env.WA_GROUP_ID;
const WA_BOT_SECRET  = process.env.WA_BOT_SECRET;
const GITHUB_TOKEN   = process.env.GITHUB_ACCESS_TOKEN;
const GITHUB_REPO    = process.env.GITHUB_REPO || 'sakunasanka/whatsapp-workflow';

// Moodle poller config
const MOODLE_URL     = (process.env.MOODLE_URL || '').replace(/\/$/, '');
const MOODLE_USER    = process.env.MOODLE_USERNAME;
const MOODLE_PASS    = process.env.MOODLE_PASSWORD;
const POLL_INTERVAL  = parseInt(process.env.POLL_INTERVAL_MS || '60000', 10);

// ─────────────────────────────────────────────
//  WhatsApp Client Setup
// ─────────────────────────────────────────────
function getChromePath() {
    // If explicitly set via env var (set in Dockerfile), always use that
    if (process.env.PUPPETEER_EXECUTABLE_PATH) return process.env.PUPPETEER_EXECUTABLE_PATH;

    const { platform } = process;
    if (platform === 'darwin') return '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    if (platform === 'win32') return 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

    // Linux fallback
    return '/usr/bin/chromium';
}

const waClient = new Client({
    authStrategy: new LocalAuth({ dataPath: '/tmp/.wwebjs_auth' }),
    puppeteer: {
        executablePath: getChromePath(),
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-gpu',
            '--disable-dev-shm-usage',
            '--disable-extensions',
            '--no-first-run',
            '--disable-breakpad',
            '--disable-blink-features=AutomationControlled',
            '--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
        ],
    },
});

let currentQR = null;

waClient.on('qr', (qr) => {
    currentQR = qr;
    console.log('\n📱  Scan this QR code with your WhatsApp:');
    qrcode.generate(qr, { small: true });
    
    console.log('\n🔗  Or use this link to generate the QR code in your browser:');
    console.log(`https://api.qrserver.com/v1/create-qr-code/?size=400x400&data=${encodeURIComponent(qr)}`);
    console.log('\n📄  Raw QR String (Copy and paste into any QR generator):');
    console.log(`${qr}\n`);
});

waClient.on('ready', () => {
    currentQR = null;
    console.log('✅  WhatsApp bot is online and ready!');
    // Start Moodle poller only after WhatsApp is connected
    if (MOODLE_URL && MOODLE_USER && MOODLE_PASS) {
        startMoodlePoller();
    } else {
        console.warn('⚠️  Moodle env vars not set — poller disabled.');
    }
});

waClient.on('auth_failure', (msg) => {
    console.error('❌  Authentication failed:', msg);
});

waClient.on('disconnected', (reason) => {
    console.warn('⚠️  Bot disconnected:', reason);
});

// Helper: type !id in a WhatsApp group to log its group ID
waClient.on('message_create', async (msg) => {
    if (msg.body === '!id') {
        const chat = await msg.getChat();
        if (chat.isGroup) {
            const groupId = chat.id._serialized;
            console.log(`📋  Group ID: ${groupId}`);
            await waClient.sendMessage(msg.from, `📋 *Group ID:* \`${groupId}\``);
        }
    }
});

// ─────────────────────────────────────────────
//  Express API
// ─────────────────────────────────────────────

/**
 * POST /send-group-msg
 * Body: { groupId, message, secret }
 * Called by GitHub Actions to send a message to the WhatsApp group.
 */
app.post('/send-group-msg', async (req, res) => {
    const { groupId, message, secret } = req.body;

    if (!groupId || !message || !secret)
        return res.status(400).json({ error: 'groupId, message, and secret are required.' });

    if (secret !== WA_BOT_SECRET) {
        console.warn('🚫  Unauthorized /send-group-msg attempt');
        return res.status(403).json({ error: 'Unauthorized' });
    }

    if (!waClient.info)
        return res.status(503).json({ error: 'WhatsApp client is not ready yet. Try again shortly.' });

    try {
        await waClient.sendMessage(groupId, message);
        console.log(`📨  Message sent to ${groupId}`);
        return res.json({ status: 'success', sentTo: groupId });
    } catch (err) {
        console.error('❌  Failed to send message:', err.message);
        return res.status(500).json({ error: err.message });
    }
});

// Health check endpoint
app.get('/health', (_req, res) => res.json({ status: 'ok' }));

// QR Code visualization endpoint
app.get('/qr', (_req, res) => {
    if (currentQR) {
        res.send(`
            <html>
            <head><meta http-equiv="refresh" content="5"></head>
            <body style="font-family: sans-serif; text-align: center; padding: 50px;">
                <h2>Scan this QR Code</h2>
                <p>This page auto-refreshes every 5 seconds. If it says "Couldn't link device", wait for it to refresh and scan immediately.</p>
                <img src="https://api.qrserver.com/v1/create-qr-code/?size=400x400&data=${encodeURIComponent(currentQR)}" />
            </body>
            </html>
        `);
    } else if (waClient.info) {
        res.send('<body style="text-align: center; padding: 50px; font-family: sans-serif;"><h2>✅ Bot is already connected!</h2></body>');
    } else {
        res.send(`
            <html>
            <head><meta http-equiv="refresh" content="5"></head>
            <body style="text-align: center; padding: 50px; font-family: sans-serif;"><h2>⏳ Generating QR Code... Please wait.</h2></body>
            </html>
        `);
    }
});

/**
 * POST /moodle-notify
 * Body: { title, message, secret }
 * Called externally (e.g. Tampermonkey) to forward a Moodle notification.
 */
app.post('/moodle-notify', async (req, res) => {
    const { title, message, secret } = req.body;

    if (secret !== WA_BOT_SECRET) {
        console.warn('🚫  Unauthorized /moodle-notify attempt');
        return res.status(403).json({ error: 'Unauthorized' });
    }

    if (!WA_GROUP_ID)
        return res.status(500).json({ error: 'WA_GROUP_ID not set in environment.' });

    if (!waClient.info)
        return res.status(503).json({ error: 'WhatsApp client not ready yet.' });

    const text = `🔔 *New Moodle Notification*\n\n*${title}*\n${message || ''}`;
    try {
        await waClient.sendMessage(WA_GROUP_ID, text);
        console.log(`📨  Moodle notification forwarded: ${title}`);
        return res.json({ status: 'success' });
    } catch (err) {
        console.error('❌  Failed to forward notification:', err.message);
        return res.status(500).json({ error: err.message });
    }
});

// ─────────────────────────────────────────────
//  Moodle Poller (runs inside this process)
// ─────────────────────────────────────────────
function startMoodlePoller() {
    const jar    = new CookieJar();
    const http   = wrapper(axios.create({ jar, withCredentials: true, maxRedirects: 10 }));

    let sesskey    = null;
    let lastSeenId = null;
    let isLoggedIn = false;

    async function login() {
        console.log('🔐  Logging into Moodle...');
        
        // Ensure credentials exist before trying to login
        if (!MOODLE_USER || !MOODLE_PASS) {
            throw new Error('MOODLE_USERNAME or MOODLE_PASSWORD missing in env vars');
        }

        const loginPage   = await http.get(`${MOODLE_URL}/login/index.php`);
        const tokenMatch  = loginPage.data.match(/<input\s+[^>]*name="logintoken"\s+[^>]*value="([^"]+)"/i) ||
                            loginPage.data.match(/value="([^"]+)"\s+[^>]*name="logintoken"/i);
        const logintoken  = tokenMatch ? tokenMatch[1] : '';

        // Strip quotes if accidentally included in .env
        const cleanUser = MOODLE_USER.replace(/^"|"$/g, '').replace(/^'|'$/g, '');
        const cleanPass = MOODLE_PASS.replace(/^"|"$/g, '').replace(/^'|'$/g, '');

        const body = new URLSearchParams({ 
            username: cleanUser, 
            password: cleanPass, 
            logintoken, 
            anchor: '' 
        });
        await http.post(`${MOODLE_URL}/login/index.php`, body.toString(), {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        });

        const dashboard = await http.get(`${MOODLE_URL}/my/`);
        if (dashboard.request?.res?.responseUrl?.includes('/login/'))
            throw new Error('Login failed — check MOODLE_USERNAME / MOODLE_PASSWORD in env');

        const sesskeyMatch = dashboard.data.match(/"sesskey":"([^"]+)"/);
        if (!sesskeyMatch) throw new Error('Could not extract sesskey — login may have failed');

        sesskey    = sesskeyMatch[1];
        isLoggedIn = true;
        console.log('✅  Logged in to Moodle');
    }

    async function fetchNotifications() {
        const response = await http.post(
            `${MOODLE_URL}/lib/ajax/service.php?sesskey=${sesskey}&info=message_popup_get_popup_notifications`,
            [{ index: 0, methodname: 'message_popup_get_popup_notifications', args: { useridto: 0, newestfirst: true, limit: 5, offset: 0 } }],
            { headers: { 'Content-Type': 'application/json' } }
        );
        const data = response.data;
        if (Array.isArray(data) && data[0]?.data?.notifications) return data[0].data.notifications;
        return [];
    }

    // Send directly via the already-connected WhatsApp client
    async function sendToWhatsApp(title, message) {
        if (!waClient.info) {
            console.warn('⚠️  WhatsApp not ready — skipping send');
            return;
        }
        if (!WA_GROUP_ID) {
            console.warn('⚠️  WA_GROUP_ID not set — skipping send');
            return;
        }
        const text = `🔔 *New Moodle Notification*\n\n*${title}*\n${message}`;
        await waClient.sendMessage(WA_GROUP_ID, text);
        console.log(`📨  Notification sent to WhatsApp: "${title}"`);
    }

    // Optionally also trigger the GitHub Actions workflow
    function triggerGitHubWorkflow(message) {
        return new Promise((resolve) => {
            if (!GITHUB_TOKEN) return resolve(); // skip if not configured

            const body = JSON.stringify({
                event_type: 'trigger-attendance',
                client_payload: { message },
            });

            const options = {
                hostname: 'api.github.com',
                path:     `/repos/${GITHUB_REPO}/dispatches`,
                method:   'POST',
                headers: {
                    'Accept':               'application/vnd.github+json',
                    'Authorization':        `Bearer ${GITHUB_TOKEN}`,
                    'X-GitHub-Api-Version': '2022-11-28',
                    'Content-Type':         'application/json',
                    'User-Agent':           'moodle-poller',
                },
            };

            const req = https.request(options, (res) => {
                if (res.statusCode === 204) console.log('✅  GitHub Actions workflow triggered.');
                else console.error(`❌  GitHub dispatch failed: ${res.statusCode}`);
                resolve();
            });
            req.on('error', (err) => { console.error('❌  GitHub dispatch error:', err.message); resolve(); });
            req.write(body);
            req.end();
        });
    }

    async function poll() {
        console.log(`\n[${new Date().toLocaleTimeString()}] 🔍 Checking Moodle for new notifications...`);
        try {
            if (!isLoggedIn) await login();

            const notifications = await fetchNotifications();
            if (!notifications.length) return;

            const latest   = notifications[0];
            const latestId = String(latest.id);

            if (lastSeenId === null) {
                lastSeenId = latestId;
                console.log(`📋  Baseline notification ID set: ${latestId}`);
                return;
            }

            if (latestId !== lastSeenId) {
                lastSeenId = latestId;
                // Ignore Moodle's automatic login alerts for the bot itself
                if (latest.eventtype === 'newlogin') return;
                const title   = latest.subject || latest.shortenedsubject || 'New Moodle Notification';
                const message = (latest.fullmessage || latest.fullmessagehtml || latest.smallmessage || '')
                    .replace(/<[^>]+>/g, '').substring(0, 400);

                console.log(`🔔  New notification: "${title}"`);

                const waMessage = `🔔 *New Moodle Notification*\n\n*${title}*\n${message}`;
                await Promise.all([
                    sendToWhatsApp(title, message),
                    triggerGitHubWorkflow(waMessage),
                ]);
            }
        } catch (err) {
            console.error('⚠️  Poll error:', err.message);
            if (err.response?.status === 401 || err.message.includes('sesskey')) {
                console.log('🔄  Session may have expired — will re-login next cycle');
                isLoggedIn = false;
                sesskey    = null;
            }
        }
    }

    console.log(`🚀  Moodle poller starting — checking every ${POLL_INTERVAL / 1000}s`);
    poll();
    setInterval(poll, POLL_INTERVAL);
}

// ─────────────────────────────────────────────
//  Start
// ─────────────────────────────────────────────
const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`🚀  API server listening on port ${PORT}`));

waClient.initialize();
