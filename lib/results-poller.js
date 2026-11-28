const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createLiveUCSCResultsClient } = require('./ucsc-results-client');

function resultId(result) {
    return createHash('sha256').update(JSON.stringify([
        result.subject, result.year, result.semester, result.credits, result.result,
    ])).digest('hex');
}

function createResultsStateStore(filename, account) {
    const accountHash = createHash('sha256').update(account).digest('hex');
    return {
        async load() {
            let state;
            try { state = JSON.parse(await fs.readFile(filename, 'utf8')); }
            catch (error) {
                if (error.code === 'ENOENT') return null;
                throw new Error(`Cannot read UCSC results state file: ${filename}`);
            }
            if (!state || typeof state !== 'object' || state.account !== accountHash || !Array.isArray(state.seen)
                || state.seen.some(id => typeof id !== 'string')) {
                throw new Error('UCSC results state is invalid or belongs to another account. Choose a different RESULTS_STATE_FILE.');
            }
            return new Set(state.seen);
        },
        async save(seen) {
            await fs.mkdir(path.dirname(filename), { recursive: true });
            const temp = `${filename}.${process.pid}.tmp`;
            await fs.writeFile(temp, JSON.stringify({ account: accountHash, seen: [...seen] }) + '\n', { mode: 0o600 });
            await fs.rename(temp, filename);
        },
    };
}

function createResultsPoller(config, channels, {
    createClient = createLiveUCSCResultsClient, logger = console,
} = {}) {
    const enabled = Object.entries(channels).filter(([, channel]) => channel.getStatus().enabled);
    const states = new Map(enabled.map(([name]) => [name, {
        store: createResultsStateStore(`${config.resultsStatePath}.${name}`, `${config.ucscIndexNo}\n${config.ucscNic}`),
        seen: null,
        loaded: false,
    }]));
    const status = Object.fromEntries(enabled.map(([name]) => [name, {
        lastCheckedAt: null, lastSuccessAt: null, lastError: null,
    }]));
    let client;
    let running = false;
    let started = false;
    let timer;

    async function initialize() {
        if (!states.size) return;
        if (!config.ucscIndexNo || !config.ucscNic) {
            const error = 'Set UCSC_INDEX_NO and UCSC_NIC to enable UCSC results monitoring.';
            for (const [name, channelStatus] of Object.entries(status)) {
                channelStatus.lastError = error;
                logger.error(`[results:${name}] ${error}`);
            }
            return;
        }
        try { client = await createClient(config); }
        catch (error) {
            for (const [name, channelStatus] of Object.entries(status)) {
                channelStatus.lastError = error.message;
                logger.error(`[results:${name}] ${error.message}`);
            }
        }
    }

    async function poll() {
        if (running) return { skipped: true };
        if (!states.size) return { skipped: true };
        running = true;
        for (const value of Object.values(status)) value.lastCheckedAt = new Date().toISOString();
        try {
            if (!client) await initialize();
            if (!client) return { error: 'UCSC results client is not configured.' };
            const results = await client.fetchResults();
            const ids = results.map(resultId);
            for (const [name, channel] of Object.entries(channels)) {
                const channelStatus = status[name];
                if (!channelStatus) continue;
                const state = states.get(name);
                try {
                    if (!state.loaded) {
                        state.seen = await state.store.load();
                        state.loaded = true;
                    }
                    if (state.seen === null) {
                        const baseline = new Set(ids);
                        await state.store.save(baseline);
                        state.seen = baseline;
                        logger.log(`[results:${name}] UCSC results baseline saved.`);
                    } else {
                        const newResults = results.filter((result, index) => !state.seen.has(ids[index]));
                        if (newResults.length) {
                            const lines = newResults.map(result =>
                                `- ${result.subject} | ${result.year}, Semester ${result.semester} | ${result.result} (${result.credits} credits)`);
                            await channel.send(
                                `New UCSC result${newResults.length === 1 ? '' : 's'} available`,
                                `${lines.join('\n')}\n\n${'https://ucsc.cmb.ac.lk/student-portal/public/index.php/results'}`,
                            );
                            const updated = new Set(state.seen);
                            for (const result of newResults) updated.add(resultId(result));
                            await state.store.save(updated);
                            state.seen = updated;
                            logger.log(`[results:${name}] Sent ${newResults.length} new result(s).`);
                        }
                    }
                    channelStatus.lastSuccessAt = new Date().toISOString();
                    channelStatus.lastError = null;
                } catch (error) {
                    channelStatus.lastError = error.message;
                    logger.error(`[results:${name}] Poll or delivery failed: ${error.message}`);
                }
            }
            return { results: results.length };
        } catch (error) {
            for (const [name, channelStatus] of Object.entries(status)) {
                channelStatus.lastError = error.message;
                logger.error(`[results:${name}] Fetch failed: ${error.message}`);
            }
            return { error: error.message };
        } finally { running = false; }
    }

    function start() {
        if (started || !states.size) return;
        started = true;
        const tick = async () => {
            await poll();
            if (started) timer = setTimeout(tick, config.resultsInterval);
        };
        void tick();
    }

    function stop() { started = false; clearTimeout(timer); }
    return { poll, start, stop, getStatus: () => structuredClone(status) };
}

module.exports = { createResultsPoller, createResultsStateStore, resultId };
