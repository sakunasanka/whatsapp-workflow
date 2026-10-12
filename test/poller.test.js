const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createPoller, createStateStore, notificationText } = require('../lib/poller');

const item = (id, eventtype = 'forum') => ({ id, eventtype, subject: `Alert ${id}`, fullmessagehtml: '<p>New post</p>' });
const logger = { log() {}, error() {} };
function setup(initial = null) {
    const fixture = { items: [], saved: initial, sent: [], failId: null };
    fixture.store = { load: async () => fixture.saved, save: async id => { fixture.saved = id; } };
    fixture.options = {
        logger, store: fixture.store,
        moodle: { fetchNotifications: async () => fixture.items },
        send: async title => {
            if (title === `Alert ${fixture.failId}`) throw new Error('Delivery unavailable');
            fixture.sent.push(title);
        },
    };
    fixture.poller = createPoller(fixture.options);
    return fixture;
}

test('first check baselines old notifications without sending; repeats do not duplicate', async () => {
    const f = setup(); f.items = [item(12), item(11)];
    await f.poller.poll(); await f.poller.poll();
    assert.equal(f.saved, '12'); assert.deepEqual(f.sent, []);
});

test('first notification after an empty baseline is delivered', async () => {
    const f = setup(); await f.poller.poll();
    assert.equal(f.saved, '0');
    f.items = [item(1)]; await f.poller.poll();
    assert.deepEqual(f.sent, ['Alert 1']);
});

test('all new notifications are delivered oldest first, including underneath a newlogin alert', async () => {
    const f = setup('10');
    f.items = [item(14, 'newlogin'), item(13), item(12), item(11), item(10)];
    await f.poller.poll(); await f.poller.poll();
    assert.deepEqual(f.sent, ['Alert 11', 'Alert 12', 'Alert 13']);
    assert.equal(f.saved, '14');
});

test('failed delivery is retried before later items; successful earlier items are not repeated', async () => {
    const f = setup('10'); f.items = [item(13), item(12), item(11)]; f.failId = 12;
    assert.match((await f.poller.poll()).error, /Delivery/);
    assert.equal(f.saved, '11'); assert.deepEqual(f.sent, ['Alert 11']);
    assert.match(f.poller.getStatus().lastError, /Delivery/);
    f.failId = null; await f.poller.poll();
    assert.equal(f.saved, '13'); assert.deepEqual(f.sent, ['Alert 11', 'Alert 12', 'Alert 13']);
    assert.equal(f.poller.getStatus().lastError, null);
});

test('restart resumes saved checkpoint and sends alerts that arrived while offline', async () => {
    const f = setup('10'); f.items = [item(11)]; await f.poller.poll();
    f.items = [item(13), item(12), item(11)];
    await createPoller(f.options).poll();
    assert.deepEqual(f.sent, ['Alert 11', 'Alert 12', 'Alert 13']);
});

test('overlapping polls are skipped', async () => {
    const f = setup('10');
    let release;
    f.options.moodle.fetchNotifications = () => new Promise(resolve => { release = resolve; });
    const first = f.poller.poll();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(await f.poller.poll(), { skipped: true });
    release([item(11)]); await first;
    assert.deepEqual(f.sent, ['Alert 11']);
});

test('fetch failure does not create a false empty baseline', async () => {
    const f = setup(); const original = f.options.moodle.fetchNotifications;
    f.options.moodle.fetchNotifications = async () => { throw new Error('Session expired'); };
    await f.poller.poll(); assert.equal(f.saved, null);
    f.options.moodle.fetchNotifications = original; f.items = [item(10)];
    await f.poller.poll(); assert.equal(f.saved, '10'); assert.deepEqual(f.sent, []);
});

test('notification IDs are compared numerically without precision loss; duplicate records send once', async () => {
    const f = setup('9007199254740992');
    f.items = [item('9007199254740994'), item('9007199254740993'), item('9007199254740993')];
    await f.poller.poll();
    assert.deepEqual(f.sent, ['Alert 9007199254740993', 'Alert 9007199254740994']);
});

test('message extraction supports Moodle fallback fields and truncates long text', () => {
    assert.deepEqual(notificationText({ shortenedsubject: 'Hi', smallmessage: '<b>There</b>' }), { title: 'Hi', message: 'There' });
    assert.equal(notificationText({ fullmessage: 'a'.repeat(500) }).message.length, 400);
});

test('file state survives store recreation; rejects corrupt state and another account', async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vle-state-test-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const filename = path.join(dir, 'state.json');
    const config = { moodleUrl: 'https://vle.example', username: 'test' };
    const store = createStateStore(filename, config);
    assert.equal(await store.load(), null);
    await store.save('42');
    assert.equal(await createStateStore(filename, config).load(), '42');
    await assert.rejects(createStateStore(filename, { ...config, username: 'another' }).load(), /another VLE account/);
    await fs.writeFile(filename, 'broken');
    await assert.rejects(store.load(), /Cannot read poller state/);
});

test('failed checkpoint write does not advance the in-memory baseline', async () => {
    const f = setup('10'); f.items = [item(11)];
    const original = f.store.save;
    f.store.save = async () => { throw new Error('Disk full'); };
    assert.match((await f.poller.poll()).error, /Disk full/);
    assert.equal(f.saved, '10');
    f.store.save = original; await f.poller.poll();
    assert.equal(f.saved, '11');
});
