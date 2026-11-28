const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { readConfig } = require('../lib/config');
const { createResultsPoller } = require('../lib/results-poller');

const logger = { log() {}, error() {} };
const newResult = {
    subject: 'Networks', year: '2025', semester: '2', credits: '4', result: 'A-',
};

async function setup(t, env = {}) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ucsc-results-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const config = readConfig({
        WHATSAPP_ENABLED: 'true', EMAIL_ENABLED: 'true',
        UCSC_INDEX_NO: 'test-index', UCSC_NIC: 'test-nic',
        RESULTS_STATE_FILE: path.join(dir, 'results.json'),
        ...env,
    });
    const state = { results: [], sent: { whatsapp: [], email: [] }, failEmail: false };
    const channels = Object.fromEntries(['whatsapp', 'email'].map(name => [name, {
        getStatus: () => ({ enabled: name === 'whatsapp' ? config.whatsappEnabled : config.emailEnabled }),
        async send(title, message) {
            if (name === 'email' && state.failEmail) throw new Error('SMTP temporarily unavailable');
            state.sent[name].push({ title, message });
        },
    }]));
    const createPoller = () => createResultsPoller(config, channels, {
        logger, createClient: async () => ({ fetchResults: async () => state.results }),
    });
    return { config, state, channels, createPoller };
}

test('baselines existing results and notifies enabled channels only for later entries', async t => {
    const f = await setup(t);
    f.state.results = [{ ...newResult, subject: 'Old subject' }];
    const poller = f.createPoller();
    await poller.poll();
    assert.deepEqual(f.state.sent, { whatsapp: [], email: [] });

    f.state.results.push(newResult);
    await poller.poll();
    await poller.poll();
    assert.deepEqual(f.state.sent.whatsapp.map(item => item.title), ['New UCSC result available']);
    assert.deepEqual(f.state.sent.email.map(item => item.title), ['New UCSC result available']);
    assert.match(f.state.sent.whatsapp[0].message, /Networks \| 2025, Semester 2 \| A-/);
});

test('delivery failures retry only on that channel and saved results survive restart', async t => {
    const f = await setup(t);
    const poller = f.createPoller();
    await poller.poll();
    f.state.failEmail = true;
    f.state.results = [{ ...newResult }];
    await poller.poll();
    assert.equal(f.state.sent.whatsapp.length, 1);
    assert.equal(f.state.sent.email.length, 0);

    f.state.failEmail = false;
    await poller.poll();
    assert.equal(f.state.sent.whatsapp.length, 1);
    assert.equal(f.state.sent.email.length, 1);

    const restarted = f.createPoller();
    await restarted.poll();
    assert.equal(f.state.sent.whatsapp.length, 1);
    assert.equal(f.state.sent.email.length, 1);
});

test('disabled email and WhatsApp channels do not create results checkpoints or send alerts', async t => {
    for (const [name, setting] of [['email', 'EMAIL_ENABLED'], ['whatsapp', 'WHATSAPP_ENABLED']]) {
        const f = await setup(t, { [setting]: 'false' });
        const poller = f.createPoller();
        await poller.poll();
        f.state.results = [{ ...newResult }];
        await poller.poll();
        assert.deepEqual(f.state.sent[name], []);
        await assert.rejects(fs.access(`${f.config.resultsStatePath}.${name}`));
    }
});
