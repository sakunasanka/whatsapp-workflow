// Read-only diagnostics: never send WhatsApp messages or dispatch GitHub workflows.
require('dotenv').config({ quiet: true });
const fs = require('node:fs');
const { readConfig, requireConfig } = require('../lib/config');
const { createLiveMoodleClient } = require('../lib/moodle-client');
const { createStateStore } = require('../lib/poller');
const { createEmailChannel } = require('../lib/email');

async function main() {
    const config = readConfig();
    let failed = false;
    function check(label, ok) {
        console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`);
        if (!ok) failed = true;
    }
    check('Node supports dependencies (20.19+ or 22.12+)',
        Number(process.versions.node.split('.')[0]) >= 24 ||
        (Number(process.versions.node.split('.')[0]) === 22 && Number(process.versions.node.split('.')[1]) >= 12) ||
        (Number(process.versions.node.split('.')[0]) === 20 && Number(process.versions.node.split('.')[1]) >= 19));
    for (const [label, value] of [
        ['MOODLE_URL', config.moodleUrl], ['MOODLE_USERNAME', config.username], ['MOODLE_PASSWORD', config.password],
        ['WA_BOT_SECRET', config.secret],
    ]) check(`${label} is set`, !!value);
    if (config.whatsappEnabled) {
        check('WA_GROUP_ID is set', !!config.groupId);
        check('Chrome executable exists', fs.existsSync(config.chromePath));
    }
    const dependencies = ['axios', 'dotenv', 'express', 'tough-cookie'];
    if (config.whatsappEnabled) dependencies.push('whatsapp-web.js', 'qrcode-terminal');
    if (config.emailEnabled) dependencies.push('nodemailer');
    for (const dependency of dependencies) {
        try { require(dependency); check(`${dependency} loads`, true); }
        catch { check(`${dependency} loads (run npm ci if missing)`, false); }
    }
    try { await import('axios-cookiejar-support'); check('axios-cookiejar-support loads', true); }
    catch { check('axios-cookiejar-support loads', false); }
    if (config.whatsappEnabled) console.log(`INFO Saved WhatsApp session folder ${fs.existsSync(config.authPath) ? 'exists (validity is unverified)' : 'is absent; linking will be required'}.`);
    console.log(`INFO Channels: WhatsApp ${config.whatsappEnabled ? 'enabled' : 'disabled'}; email ${config.emailEnabled ? 'enabled' : 'disabled'}.`);
    if (config.emailEnabled) {
        const email = createEmailChannel(config);
        check('Email SMTP settings are complete (connection unverified)', email.getStatus().configured);
        if (email.getStatus().lastError) console.error(email.getStatus().lastError);
        email.close();
    }
    console.log(`INFO Poll interval: ${config.interval / 1000}s. GitHub forwarding: ${config.githubEnabled ? 'enabled' : 'disabled'}.`);
    for (const [name, enabled, filename] of [['WhatsApp', config.whatsappEnabled, config.statePath], ['Email', config.emailEnabled, config.emailStatePath]]) {
        if (!enabled) continue;
        try {
            const state = await createStateStore(filename, config).load();
            console.log(`INFO ${name}: ${state === null ? 'No VLE baseline yet; first bot poll will establish one.' : 'Saved VLE checkpoint is valid.'}`);
        } catch (error) { failed = true; console.error(`FAIL ${name}: ${error.message}`); }
    }
    if (process.argv.includes('--vle')) {
        requireConfig(config, ['moodleUrl', 'username', 'password']);
        const moodle = await createLiveMoodleClient(config);
        console.log(`Checking VLE login and notification access (request timeout: ${config.moodleTimeout / 1000}s; no messages will be sent)...`);
        try {
            const notifications = await moodle.fetchNotifications();
            check('VLE login and notification API', true);
            console.log(`INFO Received ${notifications.length} notifications on the first page; contents are not printed.`);
        } catch (error) {
            failed = true;
            const reason = error.code === 'ECONNABORTED' ? `request timed out after ${config.moodleTimeout / 1000} seconds` : error.code || error.message;
            console.error(`FAIL VLE check at ${error.stage || 'connection'}: ${reason}`);
        }
    }
    if (process.argv.includes('--bot')) {
        const axios = require('axios');
        const healthUrl = new URL('/health', config.botUrl).toString();
        try {
            const response = await axios.get(healthUrl, { timeout: 5000, validateStatus: () => true });
            if (response.data?.channels) {
                check('At least one delivery channel is healthy', response.status === 200);
                for (const [name, channel] of Object.entries(response.data.channels)) {
                    if (!channel.enabled) { console.log(`INFO ${name} is disabled.`); continue; }
                    check(`${name} readiness`, channel.ready);
                    if (channel.poller?.enabled) check(`${name} VLE polling`, !!channel.poller.lastSuccessAt && !channel.poller.lastError);
                }
            } else {
                check('Bot health and WhatsApp connection', response.status === 200 && response.data?.whatsappReady === true);
                if (response.data?.poller?.enabled) check('VLE poller has completed a successful check', !!response.data.poller.lastSuccessAt && !response.data.poller.lastError);
            }
        } catch (error) { failed = true; console.error(`FAIL Bot unavailable: ${error.code || 'request failed'}. Start npm start first.`); }
    }
    process.exitCode = failed ? 1 : 0;
}

main().catch(error => { console.error(`FAIL ${error.message}`); process.exitCode = 1; });
