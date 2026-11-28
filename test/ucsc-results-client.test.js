const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createUCSCResultsClient, parseResults } = require('../lib/ucsc-results-client');

const resultsPage = `
<table class="table table-bordered"><tbody>
<tr><td>CS &amp; Mathematics</td><td>2025</td><td>1</td><td>3</td><td>A-</td></tr>
<tr><td>Networks</td><td>2025</td><td>2</td><td>4</td><td>Pending</td></tr>
</tbody></table>`;

function response(data, url) {
    return { data, request: { res: { responseUrl: url } } };
}

test('parses result rows and decodes HTML text', () => {
    assert.deepEqual(parseResults(resultsPage), [
        { subject: 'CS & Mathematics', year: '2025', semester: '1', credits: '3', result: 'A-' },
        { subject: 'Networks', year: '2025', semester: '2', credits: '4', result: 'Pending' },
    ]);
});

test('logs in with the CSRF token and reuses the authenticated session', async () => {
    const calls = [];
    const http = {
        async get(url) {
            calls.push(['get', url]);
            if (url.endsWith('/login')) return response('<input name="_token" value="csrf&amp;token">', url);
            return response(resultsPage, url);
        },
        async post(url, body, options) {
            calls.push(['post', url, body, options]);
            return response('', `${url.replace('/login', '')}/home`);
        },
    };
    const client = createUCSCResultsClient({ indexNo: '22001182', nic: 'test-nic', http });
    assert.equal((await client.fetchResults()).length, 2);
    assert.equal((await client.fetchResults()).length, 2);
    assert.equal(calls.filter(([method]) => method === 'post').length, 1);
    assert.match(calls.find(([method]) => method === 'post')[2], /_token=csrf%26token/);
    assert.match(calls.find(([method]) => method === 'post')[2], /index_no=22001182/);
});

test('reports missing tokens and rejected credentials clearly', async () => {
    const missingToken = createUCSCResultsClient({
        indexNo: 'test', nic: 'test', http: { get: async url => response('<form></form>', url) },
    });
    await assert.rejects(missingToken.fetchResults(), /login token was not found/);

    const failedLogin = createUCSCResultsClient({
        indexNo: 'test', nic: 'test',
        http: {
            get: async url => response('<input name="_token" value="token">', url),
            post: async url => response('invalid credentials', url),
        },
    });
    await assert.rejects(failedLogin.fetchResults(), /UCSC login failed/);
});
