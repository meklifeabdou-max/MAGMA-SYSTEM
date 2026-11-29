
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

const aiMemory = new Map();

client.once(Events.ClientReady, () => {
    console.log('==============================');
    console.log('       MAGMA SYSTEM');
    console.log('       STATUS: ONLINE');
    console.log(`Bot: ${client.user.tag}`);
    console.log(`Servers: ${client.guilds.cache.size}`);
    console.log('==============================');
});

// أوامر السلاش
client.on(Events.InteractionCreate, async interaction => {
    if (!interaction.isChatInputCommand()) return;

    const name = interaction.commandName;

    if (name === 'بنق') {
        return interaction.reply({
            content: `سرعة استجابة MAGMA SYSTEM: ${client.ws.ping}ms`
        });
    }

    if (name === 'مساعدة') {
        return interaction.reply({
            content: 'أهلاً بيك بنظام MAGMA SYSTEM. استخدم الأوامر المتاحة بالسيرفر.'
        });
    }

    if (name === 'معلومات_البوت') {
        return interaction.reply({
            content: `MAGMA SYSTEM\nالسيرفرات: ${client.guilds.cache.size}`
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
                `اسم السيرفر: ${interaction.guild.name}\n` +
                `عدد الأعضاء: ${interaction.guild.memberCount}`
        });
    }

    // بقية الأوامر تحتاج ربط وظائفها
});

// MAGMA AI
client.on(Events.MessageCreate, async message => {
    if (message.author.bot || !message.guild) return;

    const mentioned = message.mentions.has(client.user);
    let repliedToBot = false;

    if (message.reference?.messageId) {
        try {
            const original = await message.fetchReference();
            repliedToBot = original.author.id === client.user.id;
        } catch {}
    }

    if (!mentioned && !repliedToBot) return;

    const question = message.content
        .replace(/<@!?\d+>/g, '')
        .trim();

    // إذا سألوا عن صانع MAGMA SYSTEM
    if (/منو (صنعك|سواك|مطورك)|مين (صنعك|عملك)|من (صنعك|طورك)|من هو مطورك/i.test(question)) {
        const creatorId = process.env.CREATOR_ID;

        if (!creatorId) {
            return message.reply('صانعي شخص مميز، بس معرفه بعده مو مضبوط عندي!');
        }

        return message.reply({
            content:
                `صانعي ومطوري هو <@${creatorId}>.\n\n` +
                `هذا الشخص مو مجرد مطور، هذا صاحب فكرة MAGMA SYSTEM ` +
                `والعقل اللي ورا هالنظام. عنده إبداع وطموح وذوق مميز، ` +
                `ويعرف شلون يحوّل أفكاره إلى إنجازات. أفتخر إنّي من صنعه، ` +
                `وكل الاحترام والتقدير إله!`,
            allowedMentions: {
                users: [creatorId]
            }
        });
    }

    if (!process.env.AI_API_KEY) {
        return message.reply('MAGMA AI حالياً مو متصل بمفتاح الذكاء الاصطناعي.');
    }

    if (!question) {
        return message.reply('هلا بيك، شتحتاج؟ آني MAGMA AI وحاضر أساعدك.');
    }

    const memoryKey = `${message.channel.id}:${message.author.id}`;
    const history = aiMemory.get(memoryKey) || [];

    try {
        await message.channel.sendTyping();

        const response = await fetch(
            'https://api.openai.com/v1/chat/completions',
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${process.env.AI_API_KEY}`
                },
                body: JSON.stringify({
                    model: 'gpt-4o-mini',
                    messages: [
                        {
                            role: 'system',
                            content:
                                'أنت MAGMA AI، المساعد الذكي الرسمي لسيرفر MAGMA. ' +
                                'تحدث باللهجة العراقية الطبيعية دائماً، واستخدم تعابير عراقية مفهومة مثل شلونك، ' +
                                'هسه، خوش، شتحتاج، آني. لا تتكلم بالفصحى إلا إذا طلب المستخدم ذلك. ' +
                                'كن ذكي ومحترم وخفيف بالتعامل، وأجب بوضوح. ' +
                                'لا تدّعي أنك إنسان أو أنك تملك صلاحيات إدارية. ' +
                                'إذا سألك أحد عن صانعك، قل له إن صانعك هو صاحب MAGMA SYSTEM.'
                        },
                        ...history,
                        {
                            role: 'user',
                            content: question.slice(0, 2000)
                        }
                    ],
                    max_tokens: 500,
                    temperature: 0.8
                })
            }
        );

        const data = await response.json();

        if (!response.ok) {
            console.error('AI API Error:', data);
            return message.reply('صار عندي خلل بالاتصال، جرّب بعد شوي.');
        }

        const answer = data.choices?.[0]?.message?.content;

        if (!answer) {
            return message.reply('ما حصلت جواب مناسب هالمرة.');
        }

        history.push(
            { role: 'user', content: question.slice(0, 2000) },
            { role: 'assistant', content: answer }
        );

        aiMemory.set(memoryKey, history.slice(-10));

        await message.reply({
            content: answer.slice(0, 1900),
            allowedMentions: { parse: [] }
        });

    } catch (error) {
        console.error('MAGMA AI Error:', error);
        await message.reply('ما كدرت أتصل بالذكاء الاصطناعي، حاول بعدين.');
    }
});

client.on(Events.Error, error => {
    console.error('MAGMA SYSTEM Error:', error);
});

client.login(process.env.DISCORD_TOKEN);
