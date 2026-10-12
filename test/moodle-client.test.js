const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createMoodleClient } = require('../lib/moodle-client');

function fixture(pages = []) {
    const calls = [];
    const f = { calls, loginHtml: '<input value="csrf-token" type="hidden" name="logintoken">', dashboard: 'M.cfg = { "sesskey" : "session-token" };', loginCount: 0, error: null };
    f.http = {
        async get(url) {
            if (url.endsWith('/login/index.php')) { f.loginCount++; return { data: f.loginHtml }; }
            return { data: f.dashboard, request: { res: { responseUrl: f.redirect || url } } };
        },
        async post(url, data) {
            calls.push({ url, data });
            if (url.endsWith('/login/index.php')) return { data: '' };
            if (f.error) return { data: f.error };
            const offset = data[0].args.offset;
            return { data: [{ data: { notifications: pages.slice(offset, offset + 2) } }] };
        },
    };
    f.client = createMoodleClient({ url: 'https://vle.example', username: 'test-user', password: 'p&ss+word', http: f.http, pageSize: 2 });
    return f;
}

test('login extracts token in reversed attribute order and URL-encodes credentials', async () => {
    const f = fixture([{ id: 1 }]);
    assert.equal((await f.client.fetchNotifications()).length, 1);
    const body = new URLSearchParams(f.calls[0].data);
    assert.equal(body.get('password'), 'p&ss+word');
    assert.equal(body.get('logintoken'), 'csrf-token');
    assert.match(f.calls[1].url, /sesskey=session-token/);
});

test('login supports single quotes and token name before value', async () => {
    const f = fixture(); f.loginHtml = "<input name='logintoken' value='token'>";
    await f.client.fetchNotifications();
    assert.equal(new URLSearchParams(f.calls[0].data).get('logintoken'), 'token');
});

test('missing login token fails before credentials are posted', async () => {
    const f = fixture(); f.loginHtml = '<html>SSO</html>';
    await assert.rejects(f.client.fetchNotifications(), /login token missing/);
    assert.equal(f.calls.length, 0);
});

test('connection failures identify the request stage without exposing credentials', async () => {
    const f = fixture();
    f.http.get = async () => { const error = new Error('timeout'); error.code = 'ECONNABORTED'; throw error; };
    await assert.rejects(f.client.fetchNotifications(), error => error.stage === 'login page' && error.code === 'ECONNABORTED');
    assert.equal(f.calls.length, 0);
});

test('login redirect and missing dashboard sesskey are reported', async () => {
    const f = fixture(); f.redirect = 'https://vle.example/login/index.php';
    await assert.rejects(f.client.fetchNotifications(), /login failed/);
    f.redirect = null; f.dashboard = '<html>Login</html>';
    await assert.rejects(f.client.fetchNotifications(), /no sesskey/);
});

test('pagination collects beyond the first page until reaching the checkpoint', async () => {
    const f = fixture([9, 8, 7, 6, 5, 4].map(id => ({ id })));
    assert.deepEqual((await f.client.fetchNotifications('5')).map(n => n.id), [9, 8, 7, 6, 5, 4]);
    assert.deepEqual(f.calls.filter(c => Array.isArray(c.data)).map(c => c.data[0].args.offset), [0, 2, 4]);
});

test('baseline only needs the first page and successful polls reuse the session', async () => {
    const f = fixture([9, 8, 7].map(id => ({ id })));
    assert.equal((await f.client.fetchNotifications()).length, 2);
    await f.client.fetchNotifications('9');
    assert.equal(f.loginCount, 1);
});

test('HTTP 200 Moodle errors fail visibly and force a fresh login on next poll', async () => {
    const f = fixture();
    f.error = [{ error: true, exception: { errorcode: 'invalidsesskey' } }];
    await assert.rejects(f.client.fetchNotifications(), /invalidsesskey/);
    f.error = null; await f.client.fetchNotifications();
    assert.equal(f.loginCount, 2);
});

test('HTML / malformed API responses are not mistaken for an empty inbox', async () => {
    const f = fixture(); f.error = '<html>Login</html>';
    await assert.rejects(f.client.fetchNotifications(), /Unexpected Moodle response/);
});

test('invalid notification IDs are rejected', async () => {
    const f = fixture([{ id: undefined }]);
    await assert.rejects(f.client.fetchNotifications(), /invalid notification ID/);
});

test('repeated pagination pages fail rather than loop forever', async () => {
    const f = fixture();
    f.http.post = async url => ({ data: url.includes('/login/') ? '' : [{ data: { notifications: [{ id: 8 }, { id: 7 }] } }] });
    await assert.rejects(f.client.fetchNotifications('1'), /pagination did not advance/);
});
