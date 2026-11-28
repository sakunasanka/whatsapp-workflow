const RESULTS_URL = 'https://ucsc.cmb.ac.lk/student-portal/public/index.php';

function decodeHtml(value) {
    return value.replace(/&(#x[\da-f]+|#\d+|amp|apos|quot|lt|gt|nbsp);/gi, (entity, code) => {
        if (code[0] === '#') {
            const hex = code[1].toLowerCase() === 'x';
            const point = Number.parseInt(code.slice(hex ? 2 : 1), hex ? 16 : 10);
            return Number.isFinite(point) ? String.fromCodePoint(point) : entity;
        }
        return ({ amp: '&', apos: "'", quot: '"', lt: '<', gt: '>', nbsp: ' ' })[code.toLowerCase()];
    });
}

function attribute(tag, name) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const value = tag.match(new RegExp(`\\b${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))
        ?.slice(1).find(item => item !== undefined) || '';
    return decodeHtml(value);
}

function textContent(html) {
    return decodeHtml(html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
}

function parseResults(html) {
    const tables = [...html.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)]
        .filter(([table]) => /\btable-bordered\b/i.test(attribute(table.match(/<table\b[^>]*>/i)[0], 'class')));
    if (!tables.length) throw new Error('UCSC results table was not found.');

    const results = [];
    for (const [table] of tables) {
        const body = table.match(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i)?.[1];
        if (!body) continue;
        for (const [, row] of body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
            const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(([, cell]) => textContent(cell));
            if (cells.length >= 5) {
                results.push({
                    subject: cells[0],
                    year: cells[1],
                    semester: cells[2],
                    credits: cells[3],
                    result: cells[4],
                });
            }
        }
    }
    return results;
}

function responseUrl(response) {
    return response.request?.res?.responseUrl || response.config?.url || '';
}

function createUCSCResultsClient({ indexNo, nic, http, baseUrl = RESULTS_URL }) {
    let authenticated = false;
    const loginUrl = `${baseUrl}/login`;
    const resultsUrl = `${baseUrl}/results`;

    async function login() {
        const page = await http.get(loginUrl);
        const input = String(page.data).match(/<input\b[^>]*>/gi)
            ?.find(tag => attribute(tag, 'name') === '_token');
        const token = input && attribute(input, 'value');
        if (!token) throw new Error('UCSC login token was not found.');
        const payload = new URLSearchParams({ _token: token, index_no: indexNo, nic });
        const response = await http.post(loginUrl, payload.toString(), {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        });
        if (responseUrl(response).toLowerCase().includes('/login')) {
            throw new Error('UCSC login failed. Check UCSC_INDEX_NO and UCSC_NIC.');
        }
        authenticated = true;
    }

    async function fetchResults() {
        if (!authenticated) await login();
        let response = await http.get(resultsUrl);
        if (responseUrl(response).toLowerCase().includes('/login')) {
            authenticated = false;
            await login();
            response = await http.get(resultsUrl);
            if (responseUrl(response).toLowerCase().includes('/login')) {
                authenticated = false;
                throw new Error('UCSC session expired or login failed. Check UCSC_INDEX_NO and UCSC_NIC.');
            }
        }
        return parseResults(String(response.data));
    }

    return { fetchResults };
}

async function createLiveUCSCResultsClient(config) {
    const axios = require('axios');
    const { wrapper } = await import('axios-cookiejar-support');
    const { CookieJar } = require('tough-cookie');
    const http = wrapper(axios.create({
        jar: new CookieJar(), withCredentials: true, maxRedirects: 10, timeout: config.moodleTimeout,
    }));
    return createUCSCResultsClient({
        indexNo: config.ucscIndexNo, nic: config.ucscNic, http,
    });
}

module.exports = { createUCSCResultsClient, createLiveUCSCResultsClient, parseResults };
