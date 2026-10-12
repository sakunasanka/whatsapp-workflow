require('dotenv').config({ quiet: true });
const { readConfig } = require('../lib/config');
const { createEmailChannel } = require('../lib/email');

async function main() {
    const email = createEmailChannel(readConfig());
    try {
        if (process.argv.includes('--send')) {
            await email.send('Test VLE email alert', 'This is a manual email delivery test. WhatsApp is not involved.');
            console.log('PASS SMTP server accepted the test email. Check EMAIL_TO, including its spam folder.');
        } else {
            await email.verify();
            console.log('PASS SMTP connection and authentication. No email was sent.');
        }
    } finally { email.close(); }
}

main().catch(error => { console.error(`FAIL ${error.message}`); process.exitCode = 1; });
