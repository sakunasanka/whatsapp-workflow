function notificationId(value) {
    const id = String(value);
    if (!/^\d+$/.test(id)) throw new Error('Moodle returned an invalid notification ID.');
    return BigInt(id);
}

function createMoodleClient({ url, username, password, http, pageSize = 50 }) {
    let sesskey = null;
    let stage = 'login page';
    function resetSession() { sesskey = null; }

    async function login() {
        stage = 'login page';
        const page = await http.get(`${url}/login/index.php`);
        const input = String(page.data).match(/<input\b[^>]*\bname\s*=\s*["']logintoken["'][^>]*>/i)?.[0];
        const token = input?.match(/\bvalue\s*=\s*["']([^"']+)["']/i)?.[1];
        if (!token) throw new Error('Moodle login token missing. Check the VLE URL or whether SSO is required.');
        const body = new URLSearchParams({ username, password, logintoken: token, anchor: '' });
        stage = 'login submission / redirects';
        await http.post(`${url}/login/index.php`, body.toString(), {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        });
        stage = 'dashboard';
        const dashboard = await http.get(`${url}/my/`);
        if (dashboard.request?.res?.responseUrl?.includes('/login/')) {
            throw new Error('Moodle login failed. Check MOODLE_USERNAME and MOODLE_PASSWORD.');
        }
        sesskey = String(dashboard.data).match(/["']sesskey["']\s*:\s*["']([^"']+)["']/)?.[1];
        if (!sesskey) throw new Error('Moodle login failed: no sesskey found on dashboard.');
    }

    async function fetchNotifications(afterId = null) {
        try {
            if (!sesskey) await login();
            const all = new Map();
            for (let offset = 0; ; offset += pageSize) {
                stage = 'notification API';
                const response = await http.post(
                    `${url}/lib/ajax/service.php?sesskey=${encodeURIComponent(sesskey)}&info=message_popup_get_popup_notifications`,
                    [{ index: 0, methodname: 'message_popup_get_popup_notifications', args: {
                        useridto: 0, newestfirst: true, limit: pageSize, offset,
                    } }],
                    { headers: { 'Content-Type': 'application/json' } }
                );
                const result = response.data?.[0];
                if (result?.error) {
                    const code = result.exception?.errorcode || 'unknown';
                    const error = new Error(`Moodle notification API failed (${code}).`);
                    error.code = code;
                    throw error;
                }
                const notifications = result?.data?.notifications;
                if (!Array.isArray(notifications)) throw new Error('Unexpected Moodle response (possibly an expired login).');
                const previousSize = all.size;
                for (const item of notifications) {
                    notificationId(item.id);
                    all.set(String(item.id), item);
                }
                if (afterId === null || notifications.length < pageSize) break;
                // Moodle orders newest first. Continue until we reach the saved checkpoint.
                if (notifications.some(item => notificationId(item.id) <= notificationId(afterId))) break;
                if (all.size === previousSize) throw new Error('Moodle pagination did not advance.');
            }
            return [...all.values()];
        } catch (error) {
            // Moodle often returns session errors inside HTTP 200 responses.
            // A fresh login on the next poll also recovers from redirected HTML responses.
            resetSession();
            error.stage = stage;
            throw error;
        }
    }
    return { login, fetchNotifications, resetSession };
}

async function createLiveMoodleClient(config) {
    const axios = require('axios');
    const { wrapper } = await import('axios-cookiejar-support');
    const { CookieJar } = require('tough-cookie');
    const http = wrapper(axios.create({
        // The timeout includes the login's entire redirect chain, which can be slow on the VLE.
        jar: new CookieJar(), withCredentials: true, maxRedirects: 10, timeout: config.moodleTimeout ?? 60000,
    }));
    return createMoodleClient({ url: config.moodleUrl, username: config.username, password: config.password, http });
}

module.exports = { createMoodleClient, createLiveMoodleClient, notificationId };
