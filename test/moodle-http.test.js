const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { setTimeout: delay } = require('node:timers/promises');
const { createLiveMoodleClient } = require('../lib/moodle-client');

test('real HTTP transport preserves the session and allows a slow login redirect chain', async t => {
    const app = express();
    app.use(express.urlencoded({ extended: false }));
    app.get('/login/index.php', async (req, res) => {
        if (req.query.testsession) {
            if (!req.headers.cookie?.includes('MoodleSession=test-session')) return res.sendStatus(403);
            await delay(100);
            return res.redirect(303, '/');
        }
        res.setHeader('Set-Cookie', 'MoodleSession=test-session; Path=/; HttpOnly');
        res.send('<input name="logintoken" value="csrf-token">');
    });
    app.post('/login/index.php', (req, res) => {
        if (req.body.username !== 'test' || req.body.password !== 'test-password' || req.body.logintoken !== 'csrf-token') {
            return res.sendStatus(403);
        }
        res.redirect(303, '/login/index.php?testsession=1');
    });
    app.get('/', async (_req, res) => { await delay(100); res.send('<script>M.cfg = {"sesskey":"test-key"};</script>'); });
    app.get('/my/', (_req, res) => res.send('<script>M.cfg = {"sesskey":"test-key"};</script>'));
    app.post('/lib/ajax/service.php', (req, res) => {
        if (req.query.sesskey !== 'test-key' || !req.headers.cookie?.includes('MoodleSession=test-session')) return res.sendStatus(403);
        res.json([{ data: { notifications: [] } }]);
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
    t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
    const config = {
        moodleUrl: `http://127.0.0.1:${server.address().port}`,
        username: 'test', password: 'test-password', moodleTimeout: 150,
    };
    const impatient = await createLiveMoodleClient(config);
    await assert.rejects(impatient.fetchNotifications(), error =>
        error.code === 'ECONNABORTED' && error.stage === 'login submission / redirects');

    const patient = await createLiveMoodleClient({ ...config, moodleTimeout: 2000 });
    assert.deepEqual(await patient.fetchNotifications(), []);
});
