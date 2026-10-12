const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../lib/api');
const { createPoller } = require('../lib/poller');
const { createMoodleClient } = require('../lib/moodle-client');

async function server(t, options = {}) {
    const calls = [];
    const f = { calls, ready: true, fail: false, pollerStatus: { enabled: false } };
    const app = createApp({
        secret: 'test-secret', groupId: 'test-group@g.us', isReady: () => f.ready,
        getPollerStatus: () => f.pollerStatus,
        client: { sendMessage: async (...args) => { if (f.fail) throw new Error('Delivery failed'); calls.push(args); } },
        ...options,
    });
    const listener = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => { listener.once('listening', resolve); listener.once('error', reject); });
    t.after(() => new Promise(resolve => { listener.close(resolve); listener.closeAllConnections(); }));
    const base = `http://127.0.0.1:${listener.address().port}`;
    f.request = async (route, body) => {
        const response = await fetch(base + route, body === undefined ? {} : {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        return { status: response.status, data: await response.json() };
    };
    return f;
}

test('API refuses to start without a configured secret', () => {
    assert.throws(() => createApp({ client: {}, secret: '' }), /WA_BOT_SECRET/);
});

test('email endpoint authorizes and validates; works with WhatsApp disconnected', async t => {
    const sent = [];
    const email = { getStatus: () => ({ enabled: true, configured: true }), send: async (...args) => sent.push(args) };
    const f = await server(t, { email }); f.ready = false;
    assert.equal((await f.request('/send-email', {})).status, 403);
    assert.equal((await f.request('/send-email', { secret: 'test-secret' })).status, 400);
    assert.equal((await f.request('/send-email', { secret: 'test-secret', title: 'Test', message: 'Body' })).status, 200);
    assert.deepEqual(sent, [['Test', 'Body']]); assert.deepEqual(f.calls, []);
});

test('email failure and disablement do not affect existing WhatsApp endpoints', async t => {
    const email = { getStatus: () => ({ enabled: true, configured: true }), send: async () => { throw new Error('SMTP down'); } };
    const f = await server(t, { email });
    const payload = { secret: 'test-secret', title: 'Test' };
    assert.equal((await f.request('/send-email', payload)).status, 502);
    assert.equal((await f.request('/moodle-notify', payload)).status, 200);
    email.getStatus = () => ({ enabled: false });
    assert.equal((await f.request('/send-email', payload)).status, 503);
    assert.equal((await f.request('/moodle-notify', payload)).status, 200);
});

test('WhatsApp disablement prevents manual sends; email-only health stays healthy', async t => {
    const email = { enabled: true, ready: true, configured: true, poller: { enabled: false } };
    let whatsapp = { enabled: false, ready: false, poller: { enabled: false } };
    const f = await server(t, { whatsappEnabled: false, getChannelsStatus: () => ({ email, whatsapp }) });
    assert.equal((await f.request('/moodle-notify', { secret: 'test-secret', title: 'Test' })).status, 503);
    assert.deepEqual(f.calls, []);
    assert.equal((await f.request('/health')).data.status, 'ok');
    whatsapp = { ...whatsapp, enabled: true };
    const degraded = await f.request('/health');
    assert.equal(degraded.status, 200); assert.equal(degraded.data.status, 'degraded');
    email.ready = false;
    assert.equal((await f.request('/health')).status, 503);
    email.ready = true; email.configured = false;
    assert.equal((await f.request('/health')).status, 503);
});

test('notification and group routes reject missing/wrong secrets and invalid bodies', async t => {
    const f = await server(t);
    for (const route of ['/moodle-notify', '/send-group-msg']) {
        assert.equal((await f.request(route, {})).status, 403);
        assert.equal((await f.request(route, { secret: 'wrong' })).status, 403);
        assert.equal((await f.request(route, { secret: 'test-secret' })).status, 400);
    }
    assert.equal((await f.request('/moodle-notify', { secret: 'test-secret', title: 'Test', message: {} })).status, 400);
    assert.deepEqual(f.calls, []);
});

test('notification route formats and sends exactly once to configured destination', async t => {
    const f = await server(t);
    assert.equal((await f.request('/moodle-notify', { secret: 'test-secret', title: 'Exam', message: 'Tomorrow' })).status, 200);
    assert.deepEqual(f.calls, [['test-group@g.us', '🔔 *New Moodle Notification*\n\n*Exam*\nTomorrow']]);
});

test('group endpoint preserves quotes, newlines and message content', async t => {
    const f = await server(t);
    const message = 'A "quoted" title\nSecond line';
    assert.equal((await f.request('/send-group-msg', { secret: 'test-secret', groupId: 'another@g.us', message })).status, 200);
    assert.deepEqual(f.calls, [['another@g.us', message]]);
});

test('disconnected client, missing destination and failed delivery never report success', async t => {
    const payload = { secret: 'test-secret', title: 'Test' };
    const f = await server(t); f.ready = false;
    assert.equal((await f.request('/moodle-notify', payload)).status, 503);
    f.ready = true; f.fail = true;
    assert.equal((await f.request('/moodle-notify', payload)).status, 502);
    const missing = await server(t, { groupId: '' });
    assert.equal((await missing.request('/moodle-notify', payload)).status, 500);
});

test('health distinguishes connected, disconnected, starting and failed VLE polling', async t => {
    const f = await server(t);
    assert.equal((await f.request('/health')).status, 200);
    f.ready = false; assert.equal((await f.request('/health')).status, 503);
    f.ready = true; f.pollerStatus = { enabled: true, lastSuccessAt: null, lastError: null };
    assert.equal((await f.request('/health')).status, 503);
    f.pollerStatus.lastSuccessAt = new Date().toISOString();
    assert.equal((await f.request('/health')).status, 200);
    f.pollerStatus.lastError = 'Login failed';
    assert.equal((await f.request('/health')).status, 503);
});

test('simulated full pipeline: Moodle login/API -> poller -> bot HTTP API -> WhatsApp stub; failed sends retry', async t => {
    const f = await server(t);
    let items = [{ id: 10, subject: 'Old' }];
    const moodle = createMoodleClient({
        url: 'https://vle.example', username: 'test', password: 'test',
        http: {
            get: async url => ({ data: url.includes('/login/') ? '<input name="logintoken" value="token">' : '{"sesskey":"key"}' }),
            post: async url => ({ data: url.includes('/login/') ? '' : [{ data: { notifications: items } }] }),
        },
    });
    let saved = null;
    const poller = createPoller({
        moodle, logger: { log() {}, error() {} },
        store: { load: async () => saved, save: async id => { saved = id; } },
        send: async (title, message) => {
            const response = await f.request('/moodle-notify', { title, message, secret: 'test-secret' });
            if (response.status !== 200) throw new Error('Bot unavailable');
        },
    });
    await poller.poll(); assert.deepEqual(f.calls, []);
    items = [{ id: 13, eventtype: 'newlogin' }, { id: 12, subject: 'Exam' }, { id: 11, subject: 'Assignment' }, ...items];
    f.ready = false; await poller.poll(); assert.equal(saved, '10');
    f.ready = true; await poller.poll(); await poller.poll();
    assert.equal(f.calls.length, 2);
    assert.match(f.calls[0][1], /Assignment/); assert.match(f.calls[1][1], /Exam/);
    assert.equal(saved, '13');
});
