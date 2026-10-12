const express = require('express');
const { formatMessage } = require('./poller');

function createApp({ client, secret, groupId, isReady = () => !!client.info, getPollerStatus = () => ({ enabled: false }),
    whatsappEnabled = true, email, getChannelsStatus }) {
    if (!secret) throw new Error('WA_BOT_SECRET is required.');
    const app = express();
    app.use(express.json({ limit: '64kb' }));
    app.get('/health', (_req, res) => {
        const ready = isReady();
        const poller = getPollerStatus();
        if (getChannelsStatus) {
            const channels = getChannelsStatus();
            const enabled = Object.values(channels).filter(channel => channel.enabled);
            const healthy = enabled.filter(channel => channel.ready && channel.configured !== false && !channel.poller?.lastError &&
                (!channel.poller?.enabled || !!channel.poller.lastSuccessAt));
            const status = !enabled.length ? 'disabled' : !healthy.length ? 'not_ready'
                : healthy.length === enabled.length ? 'ok' : 'degraded';
            return res.status(healthy.length ? 200 : 503).json({ status, whatsappReady: ready, poller, channels });
        }
        const healthy = ready && !poller.lastError && (!poller.enabled || !!poller.lastSuccessAt);
        res.status(healthy ? 200 : 503).json({ status: healthy ? 'ok' : 'not_ready', whatsappReady: ready, poller });
    });
    const validString = value => typeof value === 'string' && value.trim().length > 0;
    for (const route of ['/send-group-msg', '/moodle-notify']) {
        app.post(route, async (req, res) => {
            const body = req.body || {};
            if (typeof body.secret !== 'string' || body.secret !== secret) return res.status(403).json({ error: 'Unauthorized' });
            const isMoodle = route === '/moodle-notify';
            if (isMoodle ? !validString(body.title) || (body.message !== undefined && typeof body.message !== 'string')
                : !validString(body.groupId) || !validString(body.message)) {
                return res.status(400).json({ error: isMoodle ? 'A title and optional text message are required.' : 'groupId and message are required.' });
            }
            if (!whatsappEnabled) return res.status(503).json({ error: 'WhatsApp is disabled (WHATSAPP_ENABLED=false).' });
            const target = isMoodle ? groupId : body.groupId;
            if (!target) return res.status(500).json({ error: 'WA_GROUP_ID not set in environment.' });
            if (!isReady()) return res.status(503).json({ error: 'WhatsApp client not ready yet.' });
            try {
                await client.sendMessage(target, isMoodle ? formatMessage(body.title, body.message) : body.message);
                res.json({ status: 'success', sentTo: target });
            } catch {
                res.status(502).json({ error: 'WhatsApp delivery failed. Try again shortly.' });
            }
        });
    }
    app.post('/send-email', async (req, res) => {
        const body = req.body || {};
        if (typeof body.secret !== 'string' || body.secret !== secret) return res.status(403).json({ error: 'Unauthorized' });
        if (!validString(body.title) || (body.message !== undefined && typeof body.message !== 'string')) {
            return res.status(400).json({ error: 'A title and optional text message are required.' });
        }
        if (!email?.getStatus().enabled) return res.status(503).json({ error: 'Email is disabled (EMAIL_ENABLED=false).' });
        if (!email.getStatus().configured) return res.status(500).json({ error: 'Email settings are incomplete or invalid. Check the bot logs.' });
        try {
            await email.send(body.title, body.message);
            res.json({ status: 'success', channel: 'email' });
        } catch { res.status(502).json({ error: 'Email delivery failed. WhatsApp remains independent.' }); }
    });
    return app;
}

module.exports = { createApp };
