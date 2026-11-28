const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readConfig, requireConfig } = require('../lib/config');

test('defaults use persistent local auth and dispatch is opt-in even when a token exists', () => {
    const config = readConfig({ GITHUB_ACCESS_TOKEN: 'test' });
    assert.equal(config.interval, 60000);
    assert.equal(config.resultsInterval, 3600000);
    assert.equal(config.moodleTimeout, 60000);
    assert.equal(config.githubEnabled, false);
    assert.equal(config.whatsappEnabled, true);
    assert.equal(config.emailEnabled, false);
    assert.equal(config.botUrl, 'http://localhost:3001/moodle-notify');
    assert.ok(config.authPath.endsWith('.wwebjs_auth'));
    assert.ok(!config.authPath.startsWith('/tmp/'));
});

test('channel switches are independent and checkpoints cannot collide', () => {
    const config = readConfig({ WHATSAPP_ENABLED: 'false', EMAIL_ENABLED: 'true' });
    assert.equal(config.whatsappEnabled, false); assert.equal(config.emailEnabled, true);
    assert.notEqual(config.statePath, config.emailStatePath);
    assert.throws(() => readConfig({ EMAIL_ENABLED: 'yes' }), /EMAIL_ENABLED/);
    assert.throws(() => readConfig({ WHATSAPP_ENABLED: 'no' }), /WHATSAPP_ENABLED/);
    assert.throws(() => readConfig({ POLLER_STATE_FILE: 'same.json', EMAIL_STATE_FILE: 'same.json' }), /must be different/);
});

test('VLE timeout is configurable and rejects invalid or unbounded values', () => {
    assert.equal(readConfig({ MOODLE_TIMEOUT_MS: '120000' }).moodleTimeout, 120000);
    for (const value of ['abc', '0', '-1', '999', '1.5', '300001']) {
        assert.throws(() => readConfig({ MOODLE_TIMEOUT_MS: value }), /MOODLE_TIMEOUT_MS/);
    }
});

test('configured port determines default bot endpoint and Moodle trailing slash is removed', () => {
    const config = readConfig({ PORT: '4000', MOODLE_URL: 'https://vle.example/' });
    assert.equal(config.botUrl, 'http://localhost:4000/moodle-notify');
    assert.equal(config.moodleUrl, 'https://vle.example');
});

test('invalid interval, port, URL and missing required fields fail early', () => {
    for (const value of ['abc', '0', '-1', '999', '2147483648']) assert.throws(() => readConfig({ POLL_INTERVAL_MS: value }), /POLL_INTERVAL_MS/);
    assert.throws(() => readConfig({ PORT: 'abc' }), /PORT/);
    assert.throws(() => readConfig({ MOODLE_URL: 'vle.example' }), /MOODLE_URL/);
    assert.throws(() => readConfig({ BOT_NOTIFY_URL: 'file:///tmp/test' }), /BOT_NOTIFY_URL/);
    for (const value of ['abc', '0', '59999', '2147483648']) {
        assert.throws(() => readConfig({ RESULTS_POLL_INTERVAL_MS: value }), /RESULTS_POLL_INTERVAL_MS/);
    }
    assert.throws(() => requireConfig(readConfig({}), ['secret']), /Missing configuration/);
});
