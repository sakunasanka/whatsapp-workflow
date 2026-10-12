const { createLiveMoodleClient } = require('./moodle-client');
const { createPoller, createStateStore } = require('./poller');

// Each channel has its own session, timer and durable checkpoint. A blocked delivery
// cannot prevent the other channel from checking for and sending newer notifications.
async function createChannelPollers(config, channels, { createMoodle = createLiveMoodleClient, logger = console } = {}) {
    const pollers = {};
    const errors = {};
    const configured = [config.moodleUrl, config.username, config.password].filter(Boolean).length;
    await Promise.all(Object.entries(channels).map(async ([name, channel]) => {
        if (!channel.getStatus().enabled || !configured) return;
        try {
            if (configured !== 3) throw new Error('Set MOODLE_URL, MOODLE_USERNAME and MOODLE_PASSWORD.');
            pollers[name] = createPoller({
                moodle: await createMoodle(config), send: channel.send,
                store: createStateStore(name === 'email' ? config.emailStatePath : config.statePath, config),
                interval: config.interval,
                logger: { log: text => logger.log(`[${name}] ${text}`), error: text => logger.error(`[${name}] ${text}`) },
            });
        } catch (error) { errors[name] = error.message; logger.error(`[${name}] ${error.message}`); }
    }));
    return {
        start() { for (const poller of Object.values(pollers)) poller.start(); },
        stop() { for (const poller of Object.values(pollers)) poller.stop(); },
        // Also used by tests and diagnostics; each channel resolves independently.
        poll: name => pollers[name]?.poll(),
        getStatus: () => Object.fromEntries(Object.entries(channels).map(([name, channel]) => [name, {
            ...channel.getStatus(),
            poller: pollers[name]?.getStatus() || { enabled: !!errors[name], lastError: errors[name] || null },
        }])),
    };
}

module.exports = { createChannelPollers };
