
const {
    Client,
    GatewayIntentBits,
    Events,
    EmbedBuilder
} = require('discord.js');

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent
    ]
});

const commandNames = [
    'تحذير', 'طرد', 'حظر', 'فك_الحظر', 'مهلة',
    'ازالة_المهلة', 'مسح', 'قفل', 'فتح', 'تبطيء',
    'الحماية', 'اعدادات_الحماية', 'منع_الروابط',
    'منع_السبام', 'القائمة_البيضاء', 'ازالة_البيضاء',
    'سجل_الحماية', 'حالة_الحماية',
    'اعداد_التكت', 'اغلاق_التكت', 'استلام_التكت',
    'اضافة_عضو', 'حذف_عضو',
    'اعلان', 'رسالة_خاصة', 'تعيين_رتبة',
    'ازالة_رتبة', 'تعيين_روم', 'نسخ_الاعدادات',
    'احصائيات_النظام',
    'ملفي', 'معلومات_عضو', 'صورة_عضو',
    'بنر_عضو', 'اقتراح',
    'مساعدة', 'بنق', 'معلومات_السيرفر',
    'معلومات_البوت', 'عدد_الاعضاء'
];

client.once(Events.ClientReady, () => {
    console.log('==============================');
    console.log('MAGMA SYSTEM ONLINE');
    console.log(`Bot: ${client.user.tag}`);
    console.log(`Servers: ${client.guilds.cache.size}`);
    console.log('==============================');
});

client.on(Events.InteractionCreate, async interaction => {
    if (!interaction.isChatInputCommand()) return;

    const name = interaction.commandName;

    if (name === 'بنق') {
        return interaction.reply({
            content: `سرعة استجابة MAGMA SYSTEM: ${client.ws.ping}ms`
        });
    }

    if (name === 'مساعدة') {
        const embed = new EmbedBuilder()
            .setColor('#202020')
            .setTitle('MAGMA SYSTEM')
            .setDescription(
                `عدد الأوامر: ${commandNames.length}\n\n` +
                commandNames.map(command => `/${command}`).join(' • ')
            )
            .setFooter({ text: 'MAGMA SYSTEM | جميع الحقوق محفوظة' });

        return interaction.reply({ embeds: [embed] });
    }

    if (name === 'معلومات_البوت') {
        return interaction.reply({
            content:
                `**MAGMA SYSTEM**\n` +
                `السيرفرات: ${client.guilds.cache.size}\n` +
                `الأعضاء: ${client.guilds.cache.reduce((total, guild) => total + guild.memberCount, 0)}`
        });
    }

    if (name === 'عدد_الاعضاء') {
        return interaction.reply({
            content: `عدد أعضاء السيرفر: ${interaction.guild.memberCount}`
        });
    }

    if (name === 'معلومات_السيرفر') {
        return interaction.reply({
            content:
                `**${interaction.guild.name}**\n` +
                `عدد الأعضاء: ${interaction.guild.memberCount}\n` +
                `عدد الرومات: ${interaction.guild.channels.cache.size}`
        });
    }

    return interaction.reply({
        content: 'هذا الأمر مسجل، لكن وظيفته قيد التجهيز.',
        ephemeral: true
    });
});

client.on(Events.Error, error => {
    console.error('MAGMA SYSTEM ERROR:', error);
});

client.login(process.env.DISCORD_TOKEN);
