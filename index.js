
const {
    Client,
    GatewayIntentBits,
    Partials,
    Events,
    EmbedBuilder,
    PermissionFlagsBits,
    REST,
    Routes
} = require('discord.js');

const fs = require('fs');
const path = require('path');

// ==========================================
// MAGMA SYSTEM | CONFIG
// ==========================================

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const GUILD_ID = process.env.GUILD_ID;
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const ADS_CHANNEL_ID = process.env.ADS_CHANNEL_ID;

const GROQ_MODEL = 'llama-3.3-70b-versatile';
const GIVEAWAY_EMOJI = '🎉';
const INVITE_REWARD = 30000000;

const DATA_FILE = path.join(__dirname, 'magma-data.json');

if (!TOKEN || !CLIENT_ID || !GUILD_ID) {
    throw new Error(
        'Missing DISCORD_TOKEN, CLIENT_ID or GUILD_ID in GitHub Secrets.'
    );
}

// ==========================================
// MAGMA SYSTEM | CLIENT
// ==========================================

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.GuildMessageReactions,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildInvites
    ],
    partials: [
        Partials.Message,
        Partials.Channel,
        Partials.Reaction,
        Partials.User
    ]
});

// ==========================================
// MAGMA SYSTEM | DATABASE
// ==========================================

function emptyDatabase() {
    return {
        balances: {},
        invites: {},
        giveaways: [],
        aiHistory: {}
    };
}

function loadDatabase() {
    try {
        if (!fs.existsSync(DATA_FILE)) {
            return emptyDatabase();
        }

        const data = JSON.parse(
            fs.readFileSync(DATA_FILE, 'utf8')
        );

        return {
            ...emptyDatabase(),
            ...data
        };
    } catch (error) {
        console.error('Database loading error:', error);
        return emptyDatabase();
    }
}

let database = loadDatabase();

function savePersistentData() {
    try {
        fs.writeFileSync(
            DATA_FILE,
            JSON.stringify(database, null, 2),
            'utf8'
        );
    } catch (error) {
        console.error('Database saving error:', error);
    }
}

// ==========================================
// MAGMA SYSTEM | BALANCE
// ==========================================

function getBalance(guildId, userId) {
    return Number(
        database.balances[guildId]?.[userId] || 0
    );
}

function setBalance(guildId, userId, amount) {
    if (!database.balances[guildId]) {
        database.balances[guildId] = {};
    }

    database.balances[guildId][userId] = Math.max(
        0,
        Math.floor(Number(amount) || 0)
    );

    savePersistentData();
}

function formatMoney(amount) {
    return Math.floor(amount).toLocaleString('en-US');
}

// ==========================================
// MAGMA SYSTEM | INVITES
// ==========================================

const inviteCache = new Map();

function getInviteStats(guildId, userId) {
    if (!database.invites[guildId]) {
        database.invites[guildId] = {};
    }

    if (!database.invites[guildId][userId]) {
        database.invites[guildId][userId] = {
            total: 0,
            claimed: 0
        };
    }

    return database.invites[guildId][userId];
}

async function cacheGuildInvites(guild) {
    try {
        const invites = await guild.invites.fetch();

        inviteCache.set(
            guild.id,
            new Map(
                invites.map(invite => [
                    invite.code,
                    invite.uses || 0
                ])
            )
        );
    } catch (error) {
        console.error(
            `Could not fetch invites for ${guild.name}:`,
            error.message
        );
    }
}

client.on(Events.InviteCreate, async invite => {
    await cacheGuildInvites(invite.guild);
});

client.on(Events.InviteDelete, async invite => {
    await cacheGuildInvites(invite.guild);
});

client.on(Events.GuildMemberAdd, async member => {
    try {
        const oldInvites = inviteCache.get(member.guild.id);

        const newInvites = await member.guild.invites.fetch();

        const usedInvite = newInvites.find(invite => {
            const oldUses = oldInvites?.get(invite.code) || 0;
            return (invite.uses || 0) > oldUses;
        });

        inviteCache.set(
            member.guild.id,
            new Map(
                newInvites.map(invite => [
                    invite.code,
                    invite.uses || 0
                ])
            )
        );

        if (!usedInvite || !usedInvite.inviter) {
            return;
        }

        const inviterId = usedInvite.inviter.id;

        if (inviterId === member.id) return;

        const stats = getInviteStats(
            member.guild.id,
            inviterId
        );

        stats.total += 1;

        savePersistentData();

        console.log(
            `${member.user.tag} joined using ${usedInvite.code}`
        );

    } catch (error) {
        console.error('Invite tracking error:', error);
    }
});

// ==========================================
// MAGMA SYSTEM | GIVEAWAYS
// ==========================================

const giveaways = database.giveaways;
const finishingGiveaways = new Set();

function makeGiveawayEmbed(giveaway, ended = false) {
    const participants = giveaway.participants || [];

    const embed = new EmbedBuilder()
        .setColor(ended ? 0x808080 : 0x2ECC71)
        .setTitle(
            ended ? 'انتهى قيفواي MAGMA' : 'قيفواي MAGMA'
        )
        .setDescription(
            `**الجائزة:** ${formatMoney(giveaway.prizeAmount)} MAGMA\n` +
            `**عدد الفائزين:** ${giveaway.winnerCount}\n` +
            `**المشاركين:** ${participants.length}\n` +
            `**ينتهي:** <t:${Math.floor(giveaway.endsAt / 1000)}:R>\n\n` +
            (ended
                ? `**الفائزون:** ${
                    giveaway.winners?.length
                        ? giveaway.winners.map(id => `<@${id}>`).join('، ')
                        : 'لا يوجد فائزون'
                }`
                : `اضغط على ${GIVEAWAY_EMOJI} للمشاركة!`)
        )
        .setFooter({
            text: 'MAGMA SYSTEM'
        });

    return embed;
}

async function updateGiveawayMessage(giveaway) {
    const channel = await client.channels.fetch(
        giveaway.channelId
    ).catch(() => null);

    if (!channel || !channel.isTextBased()) return;

    const message = await channel.messages.fetch(
        giveaway.messageId
    ).catch(() => null);

    if (!message) return;

    await message.edit({
        embeds: [
            makeGiveawayEmbed(giveaway, giveaway.ended)
        ],
        components: []
    }).catch(console.error);
}

async function syncGiveawayParticipants(giveaway) {
    const channel = await client.channels.fetch(
        giveaway.channelId
    ).catch(() => null);

    if (!channel || !channel.isTextBased()) return;

    const message = await channel.messages.fetch(
        giveaway.messageId
    ).catch(() => null);

    if (!message) return;

    const reaction = message.reactions.cache.find(
        item => item.emoji.name === GIVEAWAY_EMOJI
    );

    if (!reaction) return;

    const users = await reaction.users.fetch();

    giveaway.participants = users
        .filter(user => !user.bot)
        .map(user => user.id);

    savePersistentData();
}

async function finishGiveaway(giveaway) {
    if (
        giveaway.ended ||
        giveaway.rewardDistributed ||
        finishingGiveaways.has(giveaway.messageId)
    ) {
        return;
    }

    finishingGiveaways.add(giveaway.messageId);

    try {
        await syncGiveawayParticipants(giveaway);

        const participants = [
            ...new Set(giveaway.participants || [])
        ];

        const winnerCount = Math.min(
            giveaway.winnerCount,
            participants.length
        );

        const winners = [];

        for (let i = 0; i < winnerCount; i++) {
            const randomIndex = Math.floor(
                Math.random() * participants.length
            );

            winners.push(
                participants.splice(randomIndex, 1)[0]
            );
        }

        giveaway.ended = true;
        giveaway.winners = winners;

        if (!winners.length) {
            savePersistentData();

            await updateGiveawayMessage(giveaway);

            const channel = await client.channels.fetch(
                giveaway.channelId
            ).catch(() => null);

            if (channel?.isTextBased()) {
                await channel.send(
                    'انتهى القيفواي دون وجود مشاركين.'
                );
            }

            return;
        }

        const perWinner = Math.floor(
            giveaway.prizeAmount / winners.length
        );

        const remainder =
            giveaway.prizeAmount -
            (perWinner * winners.length);

        for (let i = 0; i < winners.length; i++) {
            const winnerId = winners[i];

            const oldBalance = getBalance(
                giveaway.guildId,
                winnerId
            );

            const reward =
                perWinner + (i === 0 ? remainder : 0);

            if (!database.balances[giveaway.guildId]) {
                database.balances[giveaway.guildId] = {};
            }

            database.balances[giveaway.guildId][winnerId] =
                oldBalance + reward;
        }

        giveaway.rewardDistributed = true;

        savePersistentData();

        await updateGiveawayMessage(giveaway);

        const channel = await client.channels.fetch(
            giveaway.channelId
        ).catch(() => null);

        if (channel?.isTextBased()) {
            await channel.send({
                content:
                    `انتهى القيفواي!\n` +
                    `الفائزون: ${winners.map(id => `<@${id}>`).join('، ')}\n` +
                    `الجائزة الإجمالية: **${formatMoney(giveaway.prizeAmount)} MAGMA**`
            });
        }

    } catch (error) {
        console.error('Finish giveaway error:', error);
    } finally {
        finishingGiveaways.delete(giveaway.messageId);
    }
}

async function checkGiveaways() {
    const now = Date.now();

    for (const giveaway of giveaways) {
        if (!giveaway.ended && giveaway.endsAt <= now) {
            await finishGiveaway(giveaway);
        }
    }
}

client.on(Events.MessageReactionAdd, async (reaction, user) => {
    if (user.bot) return;

    try {
        if (reaction.partial) {
            await reaction.fetch();
        }

        const giveaway = giveaways.find(
            item => item.messageId === reaction.message.id
        );

        if (!giveaway || giveaway.ended) return;
        if (reaction.emoji.name !== GIVEAWAY_EMOJI) return;

        if (!giveaway.participants.includes(user.id)) {
            giveaway.participants.push(user.id);
            savePersistentData();
        }

    } catch (error) {
        console.error('Giveaway reaction add error:', error);
    }
});

client.on(Events.MessageReactionRemove, async (reaction, user) => {
    if (user.bot) return;

    try {
        if (reaction.partial) {
            await reaction.fetch();
        }

        const giveaway = giveaways.find(
            item => item.messageId === reaction.message.id
        );

        if (!giveaway || giveaway.ended) return;
        if (reaction.emoji.name !== GIVEAWAY_EMOJI) return;

        giveaway.participants =
            giveaway.participants.filter(id => id !== user.id);

        savePersistentData();

    } catch (error) {
        console.error('Giveaway reaction remove error:', error);
    }
});



// ==========================================
// MAGMA SYSTEM | AUTO AI
// ==========================================

const GROQ_MODEL = 'openai/gpt-oss-120b';
const aiHistory = database.aiHistory;

function cleanAIHistory(userId) {
    const history = aiHistory[userId] || [];

    if (history.length > 12) {
        aiHistory[userId] = history.slice(-12);
    }
}

async function askAI(userId, prompt) {
    const apiKey = process.env.GROQ_API_KEY;

    if (!apiKey) {
        throw new Error('GROQ_API_KEY is missing from GitHub Secrets.');
    }

    const history = aiHistory[userId] || [];

    const messages = [
        {
            role: 'system',
            content:
                'أنت مساعد ذكي داخل سيرفر MAGMA. ' +
                'تحدث باللغة العربية بشكل طبيعي وواضح. ' +
                'كن ودوداً ومفيداً وأجب عن الأسئلة مباشرة. ' +
                'افهم سياق المحادثة السابقة ولا تكرر الإجابات.'
        },
        ...history,
        {
            role: 'user',
            content: prompt
        }
    ];

    const response = await fetch(
        'https://api.groq.com/openai/v1/chat/completions',
        {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                model: GROQ_MODEL,
                messages,
                temperature: 0.7,
                max_completion_tokens: 700
            })
        }
    );

    if (!response.ok) {
        const errorText = await response.text();

        throw new Error(
            `Groq API Error ${response.status}: ${errorText}`
        );
    }

    const data = await response.json();

    const answer =
        data.choices?.[0]?.message?.content?.trim();

    if (!answer) {
        throw new Error('Groq returned an empty response.');
    }

    history.push(
        { role: 'user', content: prompt },
        { role: 'assistant', content: answer }
    );

    aiHistory[userId] = history;

    cleanAIHistory(userId);
    savePersistentData();

    return answer;
}

// ==========================================
// MAGMA SYSTEM | AUTO AI LISTENER
// ==========================================

const processedAIMessages = new Set();

client.on(Events.MessageCreate, async message => {
    if (message.author.bot || !message.guild) return;

    const mentioned = message.mentions.has(client.user);

    let repliedToBot = false;

    if (message.reference?.messageId) {
        const repliedMessage = await message.channel.messages.fetch(
            message.reference.messageId
        ).catch(() => null);

        repliedToBot =
            repliedMessage?.author?.id === client.user.id;
    }

    // لا يرد إلا عند المنشن أو الرد على البوت
    if (!mentioned && !repliedToBot) return;

    // منع معالجة الرسالة مرتين
    if (processedAIMessages.has(message.id)) return;

    processedAIMessages.add(message.id);

    try {
        let prompt = message.content
            .replace(/<@!?\d+>/g, '')
            .trim();

        if (!prompt) {
            prompt = 'مرحبا، كيف يمكنك مساعدتي؟';
        }

        await message.channel.sendTyping();

        const answer = await askAI(
            message.author.id,
            prompt
        );

        await message.reply({
            content: answer.slice(0, 1900),
            allowedMentions: {
                repliedUser: false
            }
        });

    } catch (error) {
        console.error('MAGMA AI ERROR:', error);

        await message.reply(
            'حدث خطأ أثناء تشغيل الذكاء الاصطناعي، حاول مرة أخرى.'
        ).catch(() => {});

    } finally {
        processedAIMessages.delete(message.id);
    }
});

console.log('MAGMA AUTO AI SYSTEM LOADED.');


// ==========================================
// MAGMA SYSTEM | SLASH COMMANDS
// ==========================================

const slashCommands = [
    {
        name: 'رصيدي',
        description: 'عرض رصيدك من عملة MAGMA'
    },
    {
        name: 'تحويل',
        description: 'حساب تحويل MAGMA إلى ProBot Credits',
        options: [
            {
                type: 4,
                name: 'amount',
                description: 'كمية MAGMA',
                required: true,
                min_value: 1
            }
        ]
    },
    {
        name: 'انفايت',
        description: 'عرض إحصائيات دعواتك'
    },
    {
        name: 'استلام',
        description: 'استلام مكافآت الإنفايت'
    },
    {
        name: 'اعلان',
        description: 'إرسال إعلان في روم الإعلانات',
        options: [
            {
                type: 3,
                name: 'text',
                description: 'نص الإعلان',
                required: true
            }
        ]
    },
    {
        name: 'ذكاء',
        description: 'التحدث مع مساعد MAGMA الذكي',
        options: [
            {
                type: 3,
                name: 'question',
                description: 'سؤالك للمساعد',
                required: true
            }
        ]
    },
    {
        name: 'قيفواي',
        description: 'إنشاء قيفواي بعملة MAGMA',
        options: [
            {
                type: 4,
                name: 'prize',
                description: 'إجمالي الجائزة',
                required: true,
                min_value: 1
            },
            {
                type: 4,
                name: 'winners',
                description: 'عدد الفائزين',
                required: true,
                min_value: 1,
                max_value: 20
            },
            {
                type: 3,
                name: 'duration',
                description: 'مثال: 10m أو 2h أو 1d',
                required: true
            }
        ]
    },
    {
        name: 'اضافة',
        description: 'إضافة رصيد MAGMA لعضو',
        default_member_permissions: '32',
        options: [
            {
                type: 6,
                name: 'member',
                description: 'العضو',
                required: true
            },
            {
                type: 4,
                name: 'amount',
                description: 'المبلغ',
                required: true,
                min_value: 1
            }
        ]
    },
    {
        name: 'سحب',
        description: 'سحب رصيد MAGMA من عضو',
        default_member_permissions: '32',
        options: [
            {
                type: 6,
                name: 'member',
                description: 'العضو',
                required: true
            },
            {
                type: 4,
                name: 'amount',
                description: 'المبلغ',
                required: true,
                min_value: 1
            }
        ]
    },
    {
        name: 'تصفير',
        description: 'تصفير رصيد عضو',
        default_member_permissions: '32',
        options: [
            {
                type: 6,
                name: 'member',
                description: 'العضو',
                required: true
            }
        ]
    },
    {
        name: 'انهاء',
        description: 'إنهاء قيفواي',
        default_member_permissions: '32',
        options: [
            {
                type: 3,
                name: 'message_id',
                description: 'معرف رسالة القيفواي',
                required: true
            }
        ]
    }
];

// ==========================================
// MAGMA SYSTEM | REGISTER COMMANDS
// ==========================================

async function registerCommands() {
    const rest = new REST({ version: '10' }).setToken(TOKEN);

    await rest.put(
        Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID),
        {
            body: slashCommands
        }
    );

    console.log('MAGMA slash commands registered.');
}

// ==========================================
// MAGMA SYSTEM | DURATION
// ==========================================

function parseDuration(value) {
    const match = /^(\d+)(s|m|h|d)$/i.exec(value);

    if (!match) return null;

    const amount = Number(match[1]);
    const unit = match[2].toLowerCase();

    const multipliers = {
        s: 1000,
        m: 60000,
        h: 3600000,
        d: 86400000
    };

    const duration = amount * multipliers[unit];

    if (
        !Number.isSafeInteger(duration) ||
        duration < 10000 ||
        duration > 30 * 86400000
    ) {
        return null;
    }

    return duration;
}

// ==========================================
// MAGMA SYSTEM | INTERACTIONS
// ==========================================

client.on(Events.InteractionCreate, async interaction => {
    if (!interaction.isChatInputCommand()) return;

    const guildId = interaction.guildId;
    const userId = interaction.user.id;

    try {
        // الرصيد
        if (interaction.commandName === 'رصيدي') {
            const balance = getBalance(guildId, userId);

            return interaction.reply({
                content:
                    `رصيدك الحالي: **${formatMoney(balance)} MAGMA**`,
                ephemeral: true
            });
        }

        // التحويل
        if (interaction.commandName === 'تحويل') {
            const amount = interaction.options.getInteger('amount');

            if (amount > getBalance(guildId, userId)) {
                return interaction.reply({
                    content: 'رصيدك لا يكفي لإتمام الطلب.',
                    ephemeral: true
                });
            }

            const credits = Math.floor(amount / 2);

            if (credits < 1) {
                return interaction.reply({
                    content: 'المبلغ صغير جداً للتحويل.',
                    ephemeral: true
                });
            }

            setBalance(
                guildId,
                userId,
                getBalance(guildId, userId) - amount
            );

            return interaction.reply({
                content:
                    `تم تسجيل طلب التحويل.\n` +
                    `MAGMA: **${formatMoney(amount)}**\n` +
                    `ProBot Credits: **${formatMoney(credits)}**\n` +
                    `سيحتاج الطلب إلى تسليم يدوي من الإدارة.`
            });
        }

        // الإنفايت
        if (interaction.commandName === 'انفايت') {
            const stats = getInviteStats(guildId, userId);

            const available = Math.max(
                0,
                stats.total - stats.claimed
            );

            return interaction.reply({
                content:
                    `إجمالي دعواتك: **${stats.total}**\n` +
                    `الدعوات المستلمة: **${stats.claimed}**\n` +
                    `الدعوات المتاحة للاستلام: **${available}**\n` +
                    `مكافأة الدعوة: **${formatMoney(INVITE_REWARD)} MAGMA**`,
                ephemeral: true
            });
        }

        // استلام مكافآت الإنفايت
        if (interaction.commandName === 'استلام') {
            const stats = getInviteStats(guildId, userId);

            const available = Math.max(
                0,
                stats.total - stats.claimed
            );

            if (available < 1) {
                return interaction.reply({
                    content: 'ليس لديك مكافآت إنفايت متاحة للاستلام.',
                    ephemeral: true
                });
            }

            const reward = available * INVITE_REWARD;

            stats.claimed += available;

            setBalance(
                guildId,
                userId,
                getBalance(guildId, userId) + reward
            );

            savePersistentData();

            return interaction.reply({
                content:
                    `تم استلام **${available}** دعوة.\n` +
                    `أضيف إلى رصيدك: **${formatMoney(reward)} MAGMA**`
            });
        }

        // الإعلان
        if (interaction.commandName === 'اعلان') {
            const text = interaction.options.getString('text');

            if (!ADS_CHANNEL_ID) {
                return interaction.reply({
                    content: 'لم يتم ضبط ADS_CHANNEL_ID في GitHub Secrets.',
                    ephemeral: true
                });
            }

            const channel = await client.channels.fetch(
                ADS_CHANNEL_ID
            ).catch(() => null);

            if (!channel || !channel.isTextBased()) {
                return interaction.reply({
                    content: 'روم الإعلانات غير موجود أو غير صالح.',
                    ephemeral: true
                });
            }

            await interaction.deferReply({ ephemeral: true });

            await channel.send({
                embeds: [
                    new EmbedBuilder()
                        .setColor(0xE67E22)
                        .setTitle('إعلان جديد')
                        .setDescription(text)
                        .setFooter({
                            text: `MAGMA SYSTEM | ${interaction.user.tag}`
                        })
                        .setTimestamp()
                ],
                allowedMentions: {
                    parse: []
                }
            });

            return interaction.editReply(
                'تم إرسال إعلانك بنجاح.'
            );
        }

        // الذكاء الاصطناعي
        if (interaction.commandName === 'ذكاء') {
            const question = interaction.options.getString('question');

            await interaction.deferReply();

            const answer = await askAI(userId, question);

            return interaction.editReply({
                content: answer.slice(0, 1900)
            });
        }

        // إنشاء قيفواي
        if (interaction.commandName === 'قيفواي') {
            const prize = interaction.options.getInteger('prize');
            const winnerCount = interaction.options.getInteger('winners');
            const durationText = interaction.options.getString('duration');

            const duration = parseDuration(durationText);

            if (!duration) {
                return interaction.reply({
                    content:
                        'المدة غير صحيحة. استخدم مثلاً: 10m أو 2h أو 1d.',
                    ephemeral: true
                });
            }

            if (getBalance(guildId, userId) < prize) {
                return interaction.reply({
                    content: 'رصيدك لا يكفي لإنشاء هذا القيفواي.',
                    ephemeral: true
                });
            }

            setBalance(
                guildId,
                userId,
                getBalance(guildId, userId) - prize
            );

            const giveaway = {
                guildId,
                channelId: interaction.channelId,
                messageId: null,
                hostId: userId,
                prizeAmount: prize,
                winnerCount,
                endsAt: Date.now() + duration,
                participants: [],
                winners: [],
                ended: false,
                rewardDistributed: false
            };

            const message = await interaction.channel.send({
                embeds: [
                    makeGiveawayEmbed(giveaway)
                ]
            });

            giveaway.messageId = message.id;

            giveaways.push(giveaway);
            savePersistentData();

            await message.react(GIVEAWAY_EMOJI);

            return interaction.reply({
                content: `تم إنشاء القيفواي بنجاح!`,
                ephemeral: true
            });
        }

        // أوامر الإدارة
        if (
            ['اضافة', 'سحب', 'تصفير', 'انهاء'].includes(
                interaction.commandName
            )
        ) {
            if (
                !interaction.memberPermissions?.has(
                    PermissionFlagsBits.ManageGuild
                )
            ) {
                return interaction.reply({
                    content: 'ليس لديك صلاحية استخدام هذا الأمر.',
                    ephemeral: true
                });
            }
        }

        if (interaction.commandName === 'اضافة') {
            const member = interaction.options.getUser('member');
            const amount = interaction.options.getInteger('amount');

            setBalance(
                guildId,
                member.id,
                getBalance(guildId, member.id) + amount
            );

            return interaction.reply(
                `تمت إضافة **${formatMoney(amount)} MAGMA** إلى <@${member.id}>.`
            );
        }

        if (interaction.commandName === 'سحب') {
            const member = interaction.options.getUser('member');
            const amount = interaction.options.getInteger('amount');

            const balance = getBalance(guildId, member.id);

            if (balance < amount) {
                return interaction.reply({
                    content: 'رصيد العضو أقل من المبلغ المطلوب سحبه.',
                    ephemeral: true
                });
            }

            setBalance(
                guildId,
                member.id,
                balance - amount
            );

            return interaction.reply(
                `تم سحب **${formatMoney(amount)} MAGMA** من <@${member.id}>.`
            );
        }

        if (interaction.commandName === 'تصفير') {
            const member = interaction.options.getUser('member');

            setBalance(guildId, member.id, 0);

            return interaction.reply(
                `تم تصفير رصيد <@${member.id}>.`
            );
        }

        if (interaction.commandName === 'انهاء') {
            const messageId =
                interaction.options.getString('message_id');

            const giveaway = giveaways.find(
                item =>
                    item.messageId === messageId &&
                    item.guildId === guildId
            );

            if (!giveaway) {
                return interaction.reply({
                    content: 'لم يتم العثور على هذا القيفواي.',
                    ephemeral: true
                });
            }

            if (giveaway.ended) {
                return interaction.reply({
                    content: 'هذا القيفواي منتهٍ بالفعل.',
                    ephemeral: true
                });
            }

            await interaction.deferReply();

            await finishGiveaway(giveaway);

            return interaction.editReply(
                'تم إنهاء القيفواي.'
            );
        }

    } catch (error) {
        console.error('Interaction error:', error);

        const message = 'حدث خطأ أثناء تنفيذ الأمر. راجع سجل التشغيل.';

        if (interaction.deferred || interaction.replied) {
            await interaction.editReply({
                content: message
            }).catch(() => {});
        } else {
            await interaction.reply({
                content: message,
                ephemeral: true
            }).catch(() => {});
        }
    }
});

// ==========================================
// MAGMA SYSTEM | START
// ==========================================

client.once(Events.ClientReady, async readyClient => {
    console.log('================================');
    console.log(`MAGMA SYSTEM ONLINE`);
    console.log(`Bot: ${readyClient.user.tag}`);
    console.log(`Guild: ${GUILD_ID}`);
    console.log('================================');

    try {
        await registerCommands();

        console.log('Slash commands registered successfully.');

        for (const guild of readyClient.guilds.cache.values()) {
            await cacheGuildInvites(guild);
        }

        await checkGiveaways();

        setInterval(() => {
            checkGiveaways().catch(console.error);
        }, 15000);

        console.log('MAGMA SYSTEM is fully ready.');

    } catch (error) {
        console.error('MAGMA startup error:', error);
    }
});

client.on(Events.Error, error => {
    console.error('Discord client error:', error);
});

process.on('unhandledRejection', error => {
    console.error('Unhandled promise rejection:', error);
});

client.login(TOKEN).catch(error => {
    console.error('MAGMA LOGIN ERROR:', error);
    process.exit(1);
});
