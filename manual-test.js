// This script manually triggers a fake Moodle notification to the WhatsApp bot.
// Run this to test the bot pipeline (Moodle Poller -> Express Bot -> WhatsApp).

require('dotenv').config();
const axios = require('axios');

const BOT_URL = process.env.BOT_NOTIFY_URL || 'http://localhost:3001/moodle-notify';
const BOT_SECRET = process.env.WA_BOT_SECRET;

async function sendTestNotification() {
    console.log('🚀 Sending simulated notification to WhatsApp bot...');
    
    const payload = {
        title: '🧪 Test Moodle Alert',
        message: 'This is a manual test message to verify the WhatsApp bot is forwarding correctly. If you see this, the pipeline works!',
        secret: BOT_SECRET
    };

    try {
        const response = await axios.post(BOT_URL, payload);
        console.log('✅ Success! The bot server accepted the request.');
        console.log('👉 Check your WhatsApp group now.');
        console.log('Response:', response.data);
    } catch (error) {
        console.error('❌ Failed to send notification:', error.message);
        
        if (error.code === 'ECONNREFUSED') {
            console.error('\n⚠️  Could not connect to the bot server (localhost:3001).');
            console.error('Make sure you have "node index.js" running in another terminal!');
        } else if (error.response) {
            console.error('Bot server returned error:', error.response.status, error.response.data);
        }
    }
}

sendTestNotification();
