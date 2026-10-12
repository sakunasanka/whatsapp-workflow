const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { readConfig } = require('../lib/config');
const { createChannelPollers } = require('../lib/channel-pollers');
const { createWhatsAppChannel } = require('../lib/whatsapp');
const { createEmailChannel } = require('../lib/email');
const logger = { log() {}, error() {} };

async function fixture(t, env = {}) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vle-channels-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const config = readConfig({ MOODLE_URL: 'https://vle.example', MOODLE_USERNAME: 'test', MOODLE_PASSWORD: 'test',
        WA_GROUP_ID: 'test@g.us', EMAIL_ENABLED: 'true', POLLER_STATE_FILE: path.join(dir, 'state.json'), ...env });
    const f = { config, items: [{ id: 10, subject: 'Old' }], sent: { whatsapp: [], email: [] }, fail: {}, clients: 0 };
    f.channels = Object.fromEntries(['whatsapp', 'email'].map(name => [name, {
        getStatus: () => ({ enabled: name === 'whatsapp' ? config.whatsappEnabled : config.emailEnabled, ready: true }),
        send: async title => { if (f.fail[name]) throw new Error(`${name} unavailable`); f.sent[name].push(title); },
    }]));
    f.dependencies = { logger, createMoodle: async () => { f.clients++; return { fetchNotifications: async () => f.items }; } };
    f.create = () => createChannelPollers(config, f.channels, f.dependencies);
    f.pollers = await f.create();
    f.pollBoth = async () => Promise.all(['whatsapp', 'email'].map(name => f.pollers.poll(name)));
    await f.pollBoth();
    return f;
}

test('both enabled channels receive the same notifications once', async t => {
    const f = await fixture(t); f.items = [{ id: 11, subject: 'Assignment' }];
    await f.pollBoth(); await f.pollBoth();
    assert.deepEqual(f.sent, { whatsapp: ['Assignment'], email: ['Assignment'] });
});

for (const failing of ['email', 'whatsapp']) {
    test(`${failing} failure never blocks the other channel; restart retries only the failed delivery`, async t => {
        const f = await fixture(t); const healthy = failing === 'email' ? 'whatsapp' : 'email';
        f.fail[failing] = true;
        f.items = [{ id: 11, subject: 'First' }]; await f.pollBoth();
        f.items = [{ id: 12, subject: 'Second' }, ...f.items]; await f.pollBoth();
        assert.deepEqual(f.sent[healthy], ['First', 'Second']); assert.deepEqual(f.sent[failing], []);
        f.fail[failing] = false; f.pollers = await f.create(); await f.pollBoth();
        assert.deepEqual(f.sent[failing], ['First', 'Second']);
        assert.deepEqual(f.sent[healthy], ['First', 'Second']);
    });
}

test('a hanging WhatsApp delivery does not delay email delivery', async t => {
    const f = await fixture(t);
    let release;
    f.channels.whatsapp.send = () => new Promise(resolve => { release = resolve; });
    f.pollers = await f.create(); f.items = [{ id: 11, subject: 'New' }];
    const waiting = f.pollers.poll('whatsapp');
    await f.pollers.poll('email');
    assert.deepEqual(f.sent.email, ['New']);
    // Wait for the independent WhatsApp state read to complete before resolving its send.
    while (!release) await new Promise(resolve => setImmediate(resolve));
    release(); await waiting;
});

test('disabled channels have no poller, session, delivery or state file', async t => {
    for (const disabled of ['email', 'whatsapp']) {
        const f = await fixture(t, { [disabled === 'email' ? 'EMAIL_ENABLED' : 'WHATSAPP_ENABLED']: 'false' });
        assert.equal(f.clients, 1);
        f.items = [{ id: 11, subject: 'New' }]; await f.pollBoth();
        assert.deepEqual(f.sent[disabled], []);
        await assert.rejects(fs.access(disabled === 'email' ? f.config.emailStatePath : f.config.statePath));
    }
});

test('bad email configuration does not stop WhatsApp polling', async t => {
    const f = await fixture(t);
    f.channels.email = createEmailChannel(f.config);
    f.pollers = await f.create(); f.items = [{ id: 11, subject: 'New' }]; await f.pollBoth();
    assert.deepEqual(f.sent.whatsapp, ['New']);
    assert.match(f.pollers.getStatus().email.poller.lastError, /Email settings missing/);
});

test('Chrome startup failure is contained and email continues polling', async t => {
    const f = await fixture(t);
    const client = new EventEmitter(); client.initialize = async () => { throw new Error('Chrome launch failed'); };
    const whatsapp = createWhatsAppChannel(f.config, { logger, createClient: () => client });
    f.channels.whatsapp = whatsapp;
    f.pollers = await f.create();
    await whatsapp.start();
    assert.match(whatsapp.getStatus().lastError, /Chrome launch failed/);
    f.items = [{ id: 11, subject: 'New' }]; await f.pollBoth();
    assert.deepEqual(f.sent.email, ['New']);
});

test('disabled WhatsApp never launches Chrome; enabled WhatsApp preserves format and !id', async () => {
    const disabled = createWhatsAppChannel(readConfig({ WHATSAPP_ENABLED: 'false' }), { createClient: () => { throw new Error('must not run'); }, logger });
    await disabled.start(); await assert.rejects(disabled.send('Test'), /disabled/);
    assert.equal(disabled.getStatus().lastError, null);
    const client = new EventEmitter(); const sent = [];
    client.initialize = async () => client.emit('ready'); client.sendMessage = async (...args) => sent.push(args);
    const whatsapp = createWhatsAppChannel(readConfig({ WA_GROUP_ID: 'configured@g.us' }), { createClient: () => client, logger });
    await whatsapp.start(); await whatsapp.send('Title', 'Body');
    assert.deepEqual(sent[0], ['configured@g.us', '🔔 *New Moodle Notification*\n\n*Title*\nBody']);
    await client.listeners('message_create')[0]({ body: '!id', getChat: async () => ({ isGroup: true, id: { _serialized: 'other@g.us' } }) });
    assert.deepEqual(sent[1], ['other@g.us', 'Group ID: other@g.us']);
    client.emit('disconnected'); await assert.rejects(whatsapp.send('Test'), /disconnected/);
});
