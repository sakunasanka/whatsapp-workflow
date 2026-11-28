require('dotenv').config({ quiet: true });
const http = require('node:http');
const { readConfig, requireConfig } = require('./lib/config');
const { createApp } = require('./lib/api');
const { createWhatsAppChannel } = require('./lib/whatsapp');
const { createEmailChannel } = require('./lib/email');
const { createChannelPollers } = require('./lib/channel-pollers');
const { createResultsPoller } = require('./lib/results-poller');
const { formatMessage } = require('./lib/poller');
const { dispatch } = require('./lib/github');

async function main() {
    const config = readConfig();
    requireConfig(config, ['secret']);
    const whatsapp = createWhatsAppChannel(config);
    const email = createEmailChannel(config);
    const channels = {
        whatsapp: {
            getStatus: whatsapp.getStatus,
            send: async (title, message) => {
                await whatsapp.send(title, message);
                try { await dispatch(config, formatMessage(title, message)); }
                catch { console.error('Optional GitHub dispatch failed. WhatsApp delivery succeeded.'); }
            },
        },
        email,
    };
    const pollers = await createChannelPollers(config, channels);
    const resultsPoller = createResultsPoller(config, {
        whatsapp: {
            getStatus: whatsapp.getStatus,
            send: (title, message) => whatsapp.sendMessage(config.groupId, `🔔 *${title}*\n\n${message}`),
        },
        email: { getStatus: email.getStatus, send: email.sendResults },
    });
    const app = createApp({
        client: { sendMessage: whatsapp.sendMessage }, secret: config.secret, groupId: config.groupId,
        isReady: () => whatsapp.getStatus().ready, whatsappEnabled: config.whatsappEnabled,
        getPollerStatus: () => pollers.getStatus().whatsapp.poller,
        getChannelsStatus: pollers.getStatus, email,
    });
    app.get('/qr', (_req, res) => res.type('text').send(!config.whatsappEnabled
        ? 'WhatsApp is disabled (WHATSAPP_ENABLED=false).'
        : whatsapp.getStatus().ready ? 'WhatsApp is connected.' : 'Scan the QR code displayed in the bot terminal.'));
    const server = http.createServer(app);
    try {
        await new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(config.port, () => { server.removeListener('error', reject); resolve(); });
        });
    } catch (error) {
        email.close();
        if (error.code === 'EADDRINUSE') {
            throw new Error(`Port ${config.port} is already in use. Stop the existing bot (Ctrl+C in its terminal), then run npm start again.`);
        }
        throw error;
    }
    console.log(`API listening on port ${config.port}`);
    server.on('error', error => { console.error(`API could not start: ${error.code}`); process.exit(1); });
    const shutdown = async () => {
        pollers.stop();
        resultsPoller.stop();
        server.close();
        email.close();
        try { await whatsapp.stop(); } finally { process.exit(0); }
    };
    process.once('SIGINT', () => shutdown());
    process.once('SIGTERM', () => shutdown());
    console.log(`Channels: WhatsApp ${config.whatsappEnabled ? 'enabled' : 'disabled'}, email ${config.emailEnabled ? 'enabled' : 'disabled'}.`);
    if (email.getStatus().lastError) console.error(email.getStatus().lastError);
    // Both pollers establish their baselines immediately, even while WhatsApp is linking.
    pollers.start();
    resultsPoller.start();
    // A slow or failed WhatsApp startup must never block email or the HTTP API.
    void whatsapp.start();
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { main };
