// Alternative to the integrated pollers: use with a separate API-only WhatsApp bot.
require('dotenv').config({ quiet: true });
const axios = require('axios');
const { readConfig, requireConfig } = require('./lib/config');
const { createEmailChannel } = require('./lib/email');
const { createChannelPollers } = require('./lib/channel-pollers');
const { formatMessage } = require('./lib/poller');
const { dispatch } = require('./lib/github');

async function main() {
    const config = readConfig();
    requireConfig(config, ['moodleUrl', 'username', 'password']);
    const email = createEmailChannel(config);
    const whatsapp = {
        getStatus: () => ({ enabled: config.whatsappEnabled, ready: true }),
        send: async (title, message) => {
            requireConfig(config, ['secret']);
            const response = await axios.post(config.botUrl, { title, message, secret: config.secret }, { timeout: 20000 });
            if (response.data?.status !== 'success') throw new Error('Bot did not confirm WhatsApp delivery.');
            try { await dispatch(config, formatMessage(title, message)); }
            catch { console.error('Optional GitHub dispatch failed. WhatsApp delivery succeeded.'); }
        },
    };
    const pollers = await createChannelPollers(config, { whatsapp, email });
    console.log(`Standalone VLE pollers checking every ${config.interval / 1000}s. Do not also run the integrated pollers.`);
    pollers.start();
    const stop = () => { pollers.stop(); email.close(); process.exit(0); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { main };
