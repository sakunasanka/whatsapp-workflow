const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readConfig } = require('../lib/config');
const { createEmailChannel, smtpOptions } = require('../lib/email');

const config = () => readConfig({ EMAIL_ENABLED: 'true', SMTP_USER: 'sender@example.test', SMTP_PASSWORD: 'test-app-password', EMAIL_TO: 'me@example.test' });

test('Gmail transport uses TLS, bounded timeouts, and no external content loading', () => {
    const options = smtpOptions(config());
    assert.equal(options.host, 'smtp.gmail.com'); assert.equal(options.port, 465);
    assert.equal(options.secure, true); assert.equal(options.requireTLS, true);
    assert.equal(options.auth.user, 'sender@example.test');
    assert.equal(options.disableFileAccess, true); assert.equal(options.disableUrlAccess, true);
    assert.ok(options.socketTimeout > 0);
    const starttls = config(); starttls.email.port = '587';
    assert.equal(smtpOptions(starttls).secure, false);
});

test('email goes to the configured recipient; verify never sends a message', async () => {
    const sent = []; let verified = 0;
    const email = createEmailChannel(config(), { createTransport: () => ({
        sendMail: async payload => { sent.push(payload); return { accepted: ['me@example.test'], rejected: [] }; },
        verify: async () => { verified++; },
    }) });
    await email.verify(); assert.equal(verified, 1); assert.equal(sent.length, 0);
    await email.send('Assignment\r\nupdate', 'Due tomorrow');
    assert.equal(sent[0].from, 'sender@example.test'); assert.equal(sent[0].to, 'me@example.test');
    assert.equal(sent[0].subject, '[VLE] Assignment update'); assert.match(sent[0].text, /Due tomorrow/);
    await email.sendResults('New UCSC result available', 'Networks | 2025 | A-');
    assert.equal(sent[1].subject, '[UCSC Results] New UCSC result available');
    assert.match(sent[1].text, /New UCSC Student Portal Result/);
    assert.ok(email.getStatus().lastSentAt); assert.equal(email.getStatus().verified, true);
});

test('disabled email never creates a transport or sends anything', async () => {
    const email = createEmailChannel(readConfig({}), { createTransport: () => { throw new Error('must not run'); } });
    assert.equal(email.getStatus().enabled, false);
    await assert.rejects(email.send('test'), /disabled/);
    await assert.rejects(email.verify(), /disabled/);
});

test('email configuration failures are contained within the email channel', async () => {
    for (const env of [{}, { SMTP_PORT: 'bad' }, { SMTP_SECURE: 'bad' }]) {
        const settings = Object.keys(env).length ? { EMAIL_ENABLED: 'true', SMTP_USER: 'a', SMTP_PASSWORD: 'b', EMAIL_TO: 'c', ...env } : { EMAIL_ENABLED: 'true' };
        const email = createEmailChannel(readConfig(settings));
        assert.equal(email.getStatus().configured, false);
        await assert.rejects(email.send('test'));
    }
});

test('SMTP failure and rejected recipient fail delivery; later success clears the failure', async () => {
    let mode = 'error';
    const email = createEmailChannel(config(), { createTransport: () => ({ sendMail: async () => {
        if (mode === 'error') throw Object.assign(new Error('sensitive server reply'), { code: 'EAUTH' });
        if (mode === 'reject') return { accepted: [], rejected: ['me@example.test'] };
        return { accepted: ['me@example.test'], rejected: [] };
    } }) });
    await assert.rejects(email.send('test'), /EAUTH/);
    assert.ok(!email.getStatus().lastError.includes('sensitive'));
    mode = 'reject'; await assert.rejects(email.send('test'), /ERECIPIENT/);
    mode = 'ok'; await email.send('test'); assert.equal(email.getStatus().lastError, null);
});
