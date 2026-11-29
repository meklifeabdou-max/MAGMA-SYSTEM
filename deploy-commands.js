const { REST, Routes, SlashCommandBuilder } = require('discord.js');

const commands = [
    new SlashCommandBuilder()
        .setName('ping')
        .setDescription('معرفة سرعة استجابة MAGMA SYSTEM')
        .toJSON()
];

const rest = new REST({ version: '10' })
    .setToken(process.env.DISCORD_TOKEN);

(async () => {
    try {
        console.log('جاري تسجيل أوامر MAGMA SYSTEM...');

        await rest.put(
            Routes.applicationGuildCommands(
                process.env.CLIENT_ID,
                process.env.GUILD_ID
            ),
            { body: commands }
        );

        console.log('تم تسجيل الأوامر بنجاح!');
    } catch (error) {
        console.error(error);
    }
})();
