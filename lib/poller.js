const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { notificationId } = require('./moodle-client');

function createStateStore(filename, config) {
    const account = createHash('sha256').update(`${config.moodleUrl}\n${config.username}`).digest('hex');
    return {
        async load() {
            let state;
            try { state = JSON.parse(await fs.readFile(filename, 'utf8')); }
            catch (error) { if (error.code === 'ENOENT') return null; throw new Error('Cannot read poller state. Check POLLER_STATE_FILE.'); }
            if (state.account !== account) throw new Error('Poller state belongs to another VLE account. Choose a different POLLER_STATE_FILE.');
            notificationId(state.lastSeenId);
            return String(state.lastSeenId);
        },
        async save(lastSeenId) {
            await fs.mkdir(path.dirname(filename), { recursive: true });
            const temp = `${filename}.${process.pid}.tmp`;
            await fs.writeFile(temp, JSON.stringify({ account, lastSeenId }) + '\n', { mode: 0o600 });
            await fs.rename(temp, filename);
        },
    };
}

function notificationText(item) {
    const clean = value => String(value || '').replace(/<[^>]+>/g, '').trim();
    return {
        title: clean(item.subject || item.shortenedsubject || 'New Moodle Notification'),
        message: clean(item.fullmessage || item.fullmessagehtml || item.smallmessage).slice(0, 400),
    };
}

function formatMessage(title, message = '') {
    return `🔔 *New Moodle Notification*\n\n*${title}*\n${message}`;
}

function createPoller({ moodle, send, store, interval = 60000, logger = console }) {
    let loaded = false;
    let lastSeenId = null;
    let running = false;
    let timer = null;
    let started = false;
    const status = { enabled: true, lastCheckedAt: null, lastSuccessAt: null, lastError: null };

    async function checkpoint(id) {
        await store.save(id);
        lastSeenId = id;
    }

    async function poll() {
        if (running) return { skipped: true };
        running = true;
        status.lastCheckedAt = new Date().toISOString();
        try {
            if (!loaded) { lastSeenId = await store.load(); loaded = true; }
            const notifications = await moodle.fetchNotifications(lastSeenId);
            const ordered = [...new Map(notifications.map(item => [String(item.id), item])).values()]
                .sort((a, b) => notificationId(a.id) < notificationId(b.id) ? -1 : 1);
            let sent = 0;
            if (lastSeenId === null) {
                // First successful check establishes a baseline, even if the inbox is empty.
                await checkpoint(ordered.length ? String(ordered.at(-1).id) : '0');
                logger.log('VLE baseline saved. Future notifications will be forwarded.');
            } else {
                for (const item of ordered) {
                    if (notificationId(item.id) <= notificationId(lastSeenId)) continue;
                    if (item.eventtype !== 'newlogin') {
                        const { title, message } = notificationText(item);
                        await send(title, message);
                        sent++;
                    }
                    // A failed send leaves this item pending for the next poll.
                    await checkpoint(String(item.id));
                }
            }
            status.lastSuccessAt = new Date().toISOString();
            status.lastError = null;
            return { sent, lastSeenId };
        } catch (error) {
            status.lastError = error.message;
            logger.error(`VLE poll failed: ${error.message}`);
            return { error: error.message };
        } finally { running = false; }
    }

    function start() {
        if (started) return;
        started = true;
        const tick = async () => {
            await poll();
            if (started) timer = setTimeout(tick, interval);
        };
        void tick();
    }
    function stop() { started = false; clearTimeout(timer); }
    return { poll, start, stop, getStatus: () => ({ ...status }) };
}

module.exports = { createPoller, createStateStore, notificationText, formatMessage };
