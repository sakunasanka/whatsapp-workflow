// init.js — Triggers the GitHub Actions workflow via repository_dispatch
// Usage: node init.js "Your custom message here"
//        If no message is provided, a default message is used.

require('dotenv').config();
const https = require('https');

// ── Read message from CLI argument or fall back to a default ──────────────────
const customMessage = process.argv[2] || '🔔 Workflow triggered manually.';

const options = {
  hostname: 'api.github.com',
  path:     '/repos/sakunasanka/whatsapp-workflow/dispatches',
  method:   'POST',
  headers: {
    'Accept':               'application/vnd.github+json',
    'Authorization':        `Bearer ${process.env.GITHUB_ACCESS_TOKEN}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type':         'application/json',
    'User-Agent':           'whatsapp-workflow-init',
  },
};

const body = JSON.stringify({
  event_type: 'trigger-attendance',
  client_payload: {
    message: customMessage,   // ← this is forwarded to the GitHub Actions workflow
  },
});

const req = https.request(options, (res) => {
  if (res.statusCode === 204) {
    console.log('✅  Workflow triggered successfully.');
    console.log(`📨  Message: "${customMessage}"`);
  } else {
    console.error(`❌  Unexpected status: ${res.statusCode}`);
    process.exitCode = 1;
  }
  process.exit();
});

req.on('error', (err) => {
  console.error(`❌  Request failed: ${err.message}`);
  process.exit(1);
});

req.write(body);
req.end();
