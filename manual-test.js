// Explicit live test: sends ONE message to WA_GROUP_ID via the running bot.
require('dotenv').config({ quiet: true });
const axios = require('axios');
const { readConfig, requireConfig } = require('./lib/config');

async function main() {
    const config = readConfig();
    requireConfig(config, ['secret']);
    console.log('Sending one simulated VLE alert to the configured WhatsApp destination...');
    const response = await axios.post(config.botUrl, {
        title: 'Test VLE Alert',
        message: 'Test message: the bot can deliver to WhatsApp. VLE login is checked separately with npm run check:vle.',
        secret: config.secret,
    }, { timeout: 20000 });
    if (response.data?.status !== 'success') throw new Error('Bot did not confirm delivery.');
    console.log('Bot confirmed delivery. Check WhatsApp on your phone.');
}

if (require.main === module) main().catch(error => {
    console.error(`Test failed: ${error.response ? `HTTP ${error.response.status}` : error.code || error.message}`);
    console.error('Run npm start in another terminal and wait for WhatsApp to be ready.');
    process.exitCode = 1;
});
module.exports = { main };
