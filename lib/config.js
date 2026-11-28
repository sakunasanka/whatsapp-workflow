const path = require('node:path');

function flag(env, name, fallback) {
    if (env[name] === undefined || env[name] === '') return fallback;
    if (env[name] === 'true') return true;
    if (env[name] === 'false') return false;
    throw new Error(`${name} must be true or false.`);
}

function readConfig(env = process.env) {
    const interval = Number(env.POLL_INTERVAL_MS || 60000);
    if (!Number.isSafeInteger(interval) || interval < 1000 || interval > 2147483647) {
        throw new Error('POLL_INTERVAL_MS must be an integer between 1000 and 2147483647.');
    }
    const moodleTimeout = Number(env.MOODLE_TIMEOUT_MS || 60000);
    if (!Number.isSafeInteger(moodleTimeout) || moodleTimeout < 1000 || moodleTimeout > 300000) {
        throw new Error('MOODLE_TIMEOUT_MS must be an integer between 1000 and 300000.');
    }
    const resultsInterval = Number(env.RESULTS_POLL_INTERVAL_MS || 600000);
    if (!Number.isSafeInteger(resultsInterval) || resultsInterval < 60000 || resultsInterval > 2147483647) {
        throw new Error('RESULTS_POLL_INTERVAL_MS must be an integer between 60000 and 2147483647.');
    }
    const port = Number(env.PORT || 3001);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535.');
    const moodleUrl = (env.MOODLE_URL || '').replace(/\/+$/, '');
    const botUrl = env.BOT_NOTIFY_URL || `http://localhost:${port}/moodle-notify`;
    const statePath = path.resolve(env.POLLER_STATE_FILE || '.moodle-state.json');
    const emailStatePath = path.resolve(env.EMAIL_STATE_FILE || `${statePath}.email`);
    if (emailStatePath === statePath) throw new Error('EMAIL_STATE_FILE and POLLER_STATE_FILE must be different.');
    for (const [name, value] of [['MOODLE_URL', moodleUrl], ['BOT_NOTIFY_URL', botUrl]]) {
        if (!value) continue;
        let url;
        try { url = new URL(value); } catch { throw new Error(`${name} must be an HTTP(S) URL.`); }
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
            throw new Error(`${name} must be an HTTP(S) URL without embedded credentials.`);
        }
    }
    return {
        moodleUrl, botUrl, port, interval, moodleTimeout,
        username: env.MOODLE_USERNAME || '', password: env.MOODLE_PASSWORD || '',
        ucscIndexNo: env.UCSC_INDEX_NO || '', ucscNic: env.UCSC_NIC || '',
        resultsInterval, resultsStatePath: path.resolve(env.RESULTS_STATE_FILE || '.ucsc-results-state.json'),
        secret: env.WA_BOT_SECRET || '', groupId: env.WA_GROUP_ID || '',
        whatsappEnabled: flag(env, 'WHATSAPP_ENABLED', true),
        emailEnabled: flag(env, 'EMAIL_ENABLED', false),
        email: {
            host: env.SMTP_HOST || 'smtp.gmail.com', port: env.SMTP_PORT || '465',
            secure: env.SMTP_SECURE, user: env.SMTP_USER || '', password: env.SMTP_PASSWORD || '',
            from: env.EMAIL_FROM || env.SMTP_USER || '', to: env.EMAIL_TO || '',
        },
        authPath: path.resolve(env.WA_AUTH_PATH || '.wwebjs_auth'),
        statePath, emailStatePath,
        chromePath: env.PUPPETEER_EXECUTABLE_PATH || (process.platform === 'darwin'
            ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
            : process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : '/usr/bin/chromium'),
        githubEnabled: env.ENABLE_GITHUB_DISPATCH === 'true',
        githubToken: env.GITHUB_ACCESS_TOKEN || '',
        githubRepo: env.GITHUB_REPO || 'sakunasanka/whatsapp-workflow',
    };
}

function requireConfig(config, fields) {
    const missing = fields.filter(field => !config[field]);
    if (missing.length) throw new Error(`Missing configuration: ${missing.join(', ')}. See .env.example.`);
}

module.exports = { readConfig, requireConfig };
