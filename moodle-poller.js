require('dotenv').config();
const https = require('https');

// Debug: Print which env vars are loaded (hidden values)
console.log('🔍 Environment Check:');
console.log('MOODLE_URL exists?', !!process.env.MOODLE_URL);
console.log('MOODLE_USERNAME exists?', !!process.env.MOODLE_USERNAME);
console.log('MOODLE_PASSWORD exists?', !!process.env.MOODLE_PASSWORD);
console.log('WA_BOT_SECRET exists?', !!process.env.WA_BOT_SECRET);

const axios = require('axios');
const { wrapper } = require('axios-cookiejar-support');
const { CookieJar } = require('tough-cookie');

// ── Config (all from .env) ────────────────────────────────────────
const MOODLE_URL      = (process.env.MOODLE_URL || '').replace(/\/$/, '');
const MOODLE_USER     = process.env.MOODLE_USERNAME;
const MOODLE_PASS     = process.env.MOODLE_PASSWORD;
const BOT_URL         = process.env.BOT_NOTIFY_URL || 'http://localhost:3001/moodle-notify';
const BOT_SECRET      = process.env.WA_BOT_SECRET;
const POLL_INTERVAL   = parseInt(process.env.POLL_INTERVAL_MS || '60000', 10);
// GitHub Actions dispatch config
const GITHUB_TOKEN    = process.env.GITHUB_ACCESS_TOKEN;
const GITHUB_REPO     = process.env.GITHUB_REPO || 'sakunasanka/whatsapp-workflow'; // e.g. owner/repo
// ─────────────────────────────────────────────────────────────────

if (!MOODLE_URL || !MOODLE_USER || !MOODLE_PASS || !BOT_SECRET) {
    console.error('❌  Missing required env vars. Check MOODLE_URL, MOODLE_USERNAME, MOODLE_PASSWORD, WA_BOT_SECRET in .env');
    process.exit(1);
}

// Axios instance with persistent cookie jar (keeps session alive)
const jar = new CookieJar();
const client = wrapper(axios.create({ jar, withCredentials: true, maxRedirects: 10 }));

let sesskey = null;
let lastSeenId = null;
let isLoggedIn = false;

// ── Step 1: Login ──────────────────────────────────────────────────
async function login() {
    console.log('🔐  Logging into Moodle...');

    // Get the login page to extract logintoken (CSRF token)
    const loginPage = await client.get(`${MOODLE_URL}/login/index.php`);
    const tokenMatch = loginPage.data.match(/<input\s+[^>]*name="logintoken"\s+[^>]*value="([^"]+)"/i) || 
                       loginPage.data.match(/value="([^"]+)"\s+[^>]*name="logintoken"/i);
    const logintoken = tokenMatch ? tokenMatch[1] : '';

    // Submit credentials
    const body = new URLSearchParams({
        username: MOODLE_USER,
        password: MOODLE_PASS,
        logintoken,
        anchor: '',
    });

    await client.post(`${MOODLE_URL}/login/index.php`, body.toString(), {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });

    // Verify login by fetching the dashboard and extracting sesskey
    const dashboard = await client.get(`${MOODLE_URL}/my/`);

    if (dashboard.request?.res?.responseUrl?.includes('/login/')) {
        throw new Error('Login failed — check your username/password in .env');
    }

    const sesskeyMatch = dashboard.data.match(/"sesskey":"([^"]+)"/);
    if (!sesskeyMatch) throw new Error('Could not extract sesskey — login may have failed');

    sesskey = sesskeyMatch[1];
    isLoggedIn = true;
    console.log('✅  Logged in to Moodle');
}

// ── Step 2: Fetch latest notifications ─────────────────────────────
async function fetchNotifications() {
    const response = await client.post(
        `${MOODLE_URL}/lib/ajax/service.php?sesskey=${sesskey}&info=message_popup_get_popup_notifications`,
        [{ index: 0, methodname: 'message_popup_get_popup_notifications', args: { useridto: 0, newestfirst: true, limit: 5, offset: 0 } }],
        { headers: { 'Content-Type': 'application/json' } }
    );

    const data = response.data;
    if (Array.isArray(data) && data[0]?.data?.notifications) {
        return data[0].data.notifications;
    }
    return [];
}

// ── Step 3a: Forward to local WhatsApp bot ──────────────────────────
async function notifyWhatsApp(title, message) {
    try {
        const res = await axios.post(BOT_URL, { title, message, secret: BOT_SECRET });
        console.log(`📨  Forwarded to WhatsApp: "${title}" →`, res.data);
    } catch (err) {
        console.error('❌  Failed to call bot endpoint:', err.message);
    }
}

// ── Step 3b: Trigger GitHub Actions workflow with the message ────────
function triggerGitHubWorkflow(message) {
    return new Promise((resolve, reject) => {
        if (!GITHUB_TOKEN) {
            console.warn('⚠️  GITHUB_ACCESS_TOKEN not set — skipping GitHub dispatch');
            return resolve();
        }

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
            if (res.statusCode === 204) {
                console.log('✅  GitHub Actions workflow triggered.');
            } else {
                console.error(`❌  GitHub dispatch failed with status ${res.statusCode}`);
            }
            resolve();
        });

        req.on('error', (err) => {
            console.error('❌  GitHub dispatch request error:', err.message);
            resolve(); // don't crash the poller
        });

        req.write(body);
        req.end();
    });
}

// ── Main polling loop ───────────────────────────────────────────────
async function poll() {
    try {
        if (!isLoggedIn) await login();

        const notifications = await fetchNotifications();
        if (!notifications.length) return;

        const latest = notifications[0];
        const latestId = String(latest.id);

        if (lastSeenId === null) {
            // First run — just record current ID, don't spam
            lastSeenId = latestId;
            console.log(`📋  Baseline notification ID set: ${latestId}`);
            return;
        }

        if (latestId !== lastSeenId) {
            lastSeenId = latestId;
            
            // Ignore Moodle's automatic login alerts for the bot itself
            if (latest.eventtype === 'newlogin') return;

            const title   = latest.subject || latest.shortenedsubject || 'New Moodle Notification';
            const message = (latest.fullmessage || latest.fullmessagehtml || latest.smallmessage || '').replace(/<[^>]+>/g, '').substring(0, 400);
            console.log(`🔔  New notification: "${title}"`);

            // Build a formatted WhatsApp message from the notification
            const waMessage = `🔔 *New Moodle Notification*\n\n*${title}*\n${message}`;

            // Send via local bot AND trigger the GitHub Actions workflow
            await Promise.all([
                notifyWhatsApp(title, message),
                triggerGitHubWorkflow(waMessage),
            ]);
        }
    } catch (err) {
        console.error('⚠️  Poll error:', err.message);
        // If session expired, force re-login on next cycle
        if (err.response?.status === 401 || err.message.includes('sesskey')) {
            console.log('🔄  Session may have expired — will re-login next cycle');
            isLoggedIn = false;
            sesskey = null;
        }
    }
}

// ── Start ───────────────────────────────────────────────────────────
console.log(`🚀  Moodle poller starting — checking every ${POLL_INTERVAL / 1000}s`);
poll();
setInterval(poll, POLL_INTERVAL);
