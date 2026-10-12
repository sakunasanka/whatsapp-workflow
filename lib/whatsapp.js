const { formatMessage } = require('./poller');

function createWhatsAppChannel(config, {
    createClient = options => {
        const { Client, LocalAuth } = require('whatsapp-web.js');
        return new Client({ ...options, authStrategy: new LocalAuth({ dataPath: config.authPath }) });
    },
    showQR = qr => require('qrcode-terminal').generate(qr, { small: true }),
    logger = console,
} = {}) {
    let client;
    let ready = false;
    let lastError = null;
    let started = false;
    let stopped = false;
    async function sendMessage(target, text) {
        if (!config.whatsappEnabled) throw new Error('WhatsApp is disabled (WHATSAPP_ENABLED=false).');
        if (!ready) throw new Error('WhatsApp is disconnected; delivery will retry.');
        if (!target) throw new Error('WA_GROUP_ID is not configured.');
        return client.sendMessage(target, text);
    }
    return {
        async start() {
            if (started || !config.whatsappEnabled) return;
            started = true;
            try {
                client = createClient({ puppeteer: {
                    executablePath: config.chromePath,
                    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
                } });
                client.on('qr', qr => { ready = false; logger.log('Scan this QR in WhatsApp > Linked devices > Link a device:'); showQR(qr); });
                client.on('ready', () => { ready = true; lastError = null; logger.log('WhatsApp bot is online and ready!'); });
                client.on('authenticated', () => logger.log('WhatsApp authenticated. Waiting for chats to finish loading...'));
                client.on('auth_failure', () => { ready = false; lastError = 'WhatsApp authentication failed. Restart and link the device again.'; logger.error(lastError); });
                client.on('disconnected', () => { ready = false; lastError = 'WhatsApp disconnected. Restart the bot to reconnect.'; logger.error(lastError); });
                client.on('message_create', async msg => {
                    if (msg.body !== '!id') return;
                    try {
                        const chat = await msg.getChat();
                        if (chat.isGroup) {
                            logger.log(`Group ID: ${chat.id._serialized}`);
                            await client.sendMessage(chat.id._serialized, `Group ID: ${chat.id._serialized}`);
                        }
                    } catch { logger.error('Could not read or reply with the group ID.'); }
                });
                await client.initialize();
            } catch (error) {
                if (stopped) return;
                ready = false;
                lastError = `WhatsApp startup failed: ${error?.message || String(error)}`;
                logger.error(lastError);
                logger.error('Email and the API remain running. Restart the bot to retry WhatsApp startup.');
                try { if (client?.pupBrowser) await client.destroy(); } catch { /* Preserve startup error. */ }
            }
        },
        sendMessage,
        send: (title, message) => sendMessage(config.groupId, formatMessage(title, message)),
        async stop() { stopped = true; ready = false; if (client?.pupBrowser) await client.destroy(); },
        getStatus: () => ({ enabled: config.whatsappEnabled, ready, configured: !!config.groupId,
            lastError: lastError || (config.whatsappEnabled && !config.groupId ? 'WA_GROUP_ID is not configured.' : null) }),
    };
}

module.exports = { createWhatsAppChannel };
