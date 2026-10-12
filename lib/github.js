async function dispatch(config, message) {
    if (!config.githubEnabled) return;
    if (!config.githubToken) throw new Error('GITHUB_ACCESS_TOKEN is required when ENABLE_GITHUB_DISPATCH=true.');
    if (!/^[\w.-]+\/[\w.-]+$/.test(config.githubRepo)) throw new Error('GITHUB_REPO must be owner/repo.');
    const axios = require('axios');
    await axios.post(`https://api.github.com/repos/${config.githubRepo}/dispatches`, {
        event_type: 'trigger-attendance', client_payload: { message },
    }, {
        timeout: 20000,
        headers: { Authorization: `Bearer ${config.githubToken}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    });
}

module.exports = { dispatch };
