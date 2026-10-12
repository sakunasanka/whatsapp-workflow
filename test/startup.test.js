const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const net = require('node:net');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

test('occupied port exits clearly before starting Chrome or notification polling', { timeout: 15000 }, async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vle-port-test-'));
    const reservation = net.createServer().listen(0);
    await once(reservation, 'listening');
    t.after(async () => { await new Promise(resolve => reservation.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); });
    const child = spawn(process.execPath, [path.resolve(__dirname, '../index.js')], {
        cwd: dir, stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, PORT: String(reservation.address().port), WA_BOT_SECRET: 'test',
            WHATSAPP_ENABLED: 'true', EMAIL_ENABLED: 'false',
            MOODLE_URL: '', MOODLE_USERNAME: '', MOODLE_PASSWORD: '',
            WA_AUTH_PATH: path.join(dir, 'auth'), PUPPETEER_EXECUTABLE_PATH: path.join(dir, 'missing-chrome'),
            POLLER_STATE_FILE: path.join(dir, 'wa.json'), EMAIL_STATE_FILE: path.join(dir, 'email.json') },
    });
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    t.after(() => { if (child.exitCode === null) child.kill('SIGTERM'); });
    const [code] = await once(child, 'close');
    assert.equal(code, 1);
    assert.match(output, /already in use/);
    assert.doesNotMatch(output, /API listening|Channels:|WhatsApp startup failed/);
    await assert.rejects(fs.access(path.join(dir, 'auth')));
});

test('actual server survives Chrome launch failure with email available', { timeout: 15000 }, async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vle-startup-test-'));
    const reservation = net.createServer().listen(0, '127.0.0.1');
    await once(reservation, 'listening');
    const port = reservation.address().port;
    await new Promise(resolve => reservation.close(resolve));
    const child = spawn(process.execPath, [path.resolve(__dirname, '../index.js')], {
        cwd: dir, stdio: ['ignore', 'pipe', 'pipe'],
        env: {
            ...process.env, PORT: String(port), WA_BOT_SECRET: 'test-only-secret',
            WHATSAPP_ENABLED: 'true', EMAIL_ENABLED: 'true',
            MOODLE_URL: '', MOODLE_USERNAME: '', MOODLE_PASSWORD: '',
            WA_AUTH_PATH: path.join(dir, 'auth'), WA_GROUP_ID: 'test@g.us',
            PUPPETEER_EXECUTABLE_PATH: path.join(dir, 'nonexistent-chrome'),
            SMTP_HOST: '127.0.0.1', SMTP_PORT: '465', SMTP_SECURE: 'true',
            SMTP_USER: 'sender@example.test', SMTP_PASSWORD: 'fake',
            EMAIL_FROM: 'sender@example.test', EMAIL_TO: 'recipient@example.test',
            POLLER_STATE_FILE: path.join(dir, 'wa.json'), EMAIL_STATE_FILE: path.join(dir, 'email.json'),
            ENABLE_GITHUB_DISPATCH: 'false',
        },
    });
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    t.after(async () => {
        if (child.exitCode === null) {
            const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited;
        }
        await fs.rm(dir, { recursive: true, force: true });
    });
    for (let attempt = 0; attempt < 100 && !output.includes('WhatsApp startup failed:'); attempt++) {
        assert.equal(child.exitCode, null, output);
        await delay(50);
    }
    assert.match(output, /WhatsApp startup failed:/);
    const response = await fetch(`http://127.0.0.1:${port}/health`);
    const health = await response.json();
    assert.equal(response.status, 200);
    assert.equal(health.status, 'degraded');
    assert.equal(health.channels.whatsapp.ready, false);
    assert.equal(health.channels.email.configured, true);
    assert.equal(child.exitCode, null);
});
