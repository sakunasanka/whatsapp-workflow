function smtpOptions(config) {
    const email = config.email;
    const missing = ['host', 'user', 'password', 'from', 'to'].filter(key => !email[key]?.trim());
    if (missing.length) throw new Error(`Email settings missing: ${missing.join(', ')}. Set SMTP_USER, SMTP_PASSWORD and EMAIL_TO in .env.`);
    const port = Number(email.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('SMTP_PORT must be between 1 and 65535.');
    if (email.secure && !['true', 'false'].includes(email.secure)) throw new Error('SMTP_SECURE must be true or false.');
    return {
        host: email.host, port, secure: email.secure ? email.secure === 'true' : port === 465,
        requireTLS: true,
        auth: { user: email.user, pass: email.password },
        connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 30000, dnsTimeout: 10000,
        disableFileAccess: true, disableUrlAccess: true,
    };
}

function createEmailChannel(config, { createTransport = options => require('nodemailer').createTransport(options) } = {}) {
    let transport;
    let setupError;
    let lastError = null;
    let lastSentAt = null;
    let verified = false;
    if (config.emailEnabled) {
        try { transport = createTransport(smtpOptions(config)); }
        catch (error) { setupError = error.message; }
    }
    function requireTransport() {
        if (!config.emailEnabled) throw new Error('Email is disabled (EMAIL_ENABLED=false).');
        if (setupError) throw new Error(setupError);
    }
    async function operation(action) {
        requireTransport();
        try {
            const result = await action(); lastError = null; return result;
        } catch (error) {
            // Avoid printing server replies that may contain authentication details.
            lastError = `Email delivery/connection failed (${error.code || 'SMTP error'}).`;
            throw new Error(lastError);
        }
    }
    async function sendWithLabel(title, message, label, heading) {
        return operation(async () => {
            const info = await transport.sendMail({
                from: config.email.from, to: config.email.to,
                subject: `[${label}] ${String(title).replace(/[\r\n]+/g, ' ')}`,
                text: `${heading}\n\n${title}\n\n${message}`,
            });
            if (!info.accepted?.length || info.rejected?.length) throw Object.assign(new Error('Recipient rejected'), { code: 'ERECIPIENT' });
            lastSentAt = new Date().toISOString();
            return { status: 'success' };
        });
    }
    return {
        send: (title, message = '') => sendWithLabel(title, message, 'VLE', 'New Moodle Notification'),
        sendResults: (title, message = '') => sendWithLabel(title, message, 'UCSC Results', 'New UCSC Student Portal Result'),
        async verify() { await operation(() => transport.verify()); verified = true; },
        close() { transport?.close?.(); },
        getStatus: () => ({ enabled: config.emailEnabled, ready: !!transport && !lastError,
            configured: !!transport, verified, lastSentAt, lastError: setupError || lastError }),
    };
}

module.exports = { smtpOptions, createEmailChannel };
