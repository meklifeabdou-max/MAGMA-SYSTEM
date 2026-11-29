
const { Client, GatewayIntentBits } = require('discord.js');

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent
    ]
});

client.once('ready', () => {
    console.log('================================');
    console.log('       MAGMA SYSTEM');
    console.log('       STATUS: ONLINE');
    console.log(`Bot: ${client.user.tag}`);
    console.log(`Servers: ${client.guilds.cache.size}`);
    console.log('================================');
});

client.on('error', error => {
    console.error('Discord Error:', error);
});

client.login(process.env.DISCORD_TOKEN);
