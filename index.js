
const {
    Client,
    GatewayIntentBits,
    Events,
    EmbedBuilder,
    PermissionFlagsBits,
    ChannelType,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle
} = require('discord.js');

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent
    ]
});

// ==========================================
// MAGMA SYSTEM | STORAGE
// ==========================================

let economy = { balances: {}, conversionRequests: [] };
let giveaways = [];
let conversionRequests = [];

const CONVERSION_REQUEST_CHANNEL_ID = '1576911862379970560';
const handlingConversions = new Set();
const creatingConversionRequests = new Set();

let dataReady = Promise.resolve();
let saveQueue = Promise.resolve();

const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const GITHUB_REPOSITORY = process.env.GITHUB_REPOSITORY;
const GITHUB_BRANCH = process.env.GITHUB_REF_NAME || 'main';

function githubHeaders() {
    return {
        Authorization: `Bearer ${GITHUB_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
    };
}

function githubFileUrl(path) {
    const safePath = path.split('/').map(encodeURIComponent).join('/');
    return `https://api.github.com/repos/${GITHUB_REPOSITORY}/contents/${safePath}?ref=${encodeURIComponent(GITHUB_BRANCH)}`;
}

async function readGitHubJson(path, fallback) {
    const response = await fetch(githubFileUrl(path), {
        headers: githubHeaders()
    });

    if (response.status === 404) return fallback;

    if (!response.ok) {
        throw new Error(`GitHub read error ${response.status}`);
    }

    const file = await response.json();
    const content = Buffer.from(
        file.content.replace(/\n/g, ''),
        'base64'
    ).toString('utf8');

    return JSON.parse(content);
}

async function writeGitHubJson(path, data) {
    const url = githubFileUrl(path);

    const getResponse = await fetch(url, {
        headers: githubHeaders()
    });

    let sha;

    if (getResponse.ok) {
        const oldFile = await getResponse.json();
        sha = oldFile.sha;
    } else if (getResponse.status !== 404) {
        throw new Error(`GitHub file check failed: ${getResponse.status}`);
    }

    const body = {
        message: `Update MAGMA ${path}`,
        content: Buffer.from(
            JSON.stringify(data, null, 2),
            'utf8'
        ).toString('base64'),
        branch: GITHUB_BRANCH
    };

    if (sha) body.sha = sha;

    const response = await fetch(url.split('?')[0], {
        method: 'PUT',
        headers: {
            ...githubHeaders(),
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
    });

    if (!response.ok) {
        const error = await response.text();
        throw new Error(`GitHub save failed: ${response.status} ${error}`);
    }
}

async function loadPersistentData() {
    if (!GITHUB_TOKEN || !GITHUB_REPOSITORY) {
        console.error('GitHub environment variables are missing.');
        return;
    }

    try {
        economy = await readGitHubJson('data.json', {
            balances: {},
            conversionRequests: []
        });

        giveaways = await readGitHubJson('giveaways.json', []);

        if (!economy || typeof economy !== 'object') {
            economy = { balances: {}, conversionRequests: [] };
        }

        if (!economy.balances) economy.balances = {};
        if (!Array.isArray(giveaways)) giveaways = [];

        if (!Array.isArray(economy.conversionRequests)) {
            economy.conversionRequests = [];
        }

        conversionRequests = economy.conversionRequests;

        console.log('MAGMA data loaded from GitHub.');
    } catch (error) {
        console.error('Could not load MAGMA data:', error);
    }
}

function savePersistentData() {
    if (!GITHUB_TOKEN || !GITHUB_REPOSITORY) {
        console.error('Cannot save: GitHub environment variables are missing.');
        return Promise.reject(
            new Error('GitHub environment variables are missing.')
        );
    }

    saveQueue = saveQueue.catch(() => {}).then(async () => {
        economy.conversionRequests = conversionRequests;

        await writeGitHubJson('data.json', economy);
        await writeGitHubJson('giveaways.json', giveaways);

        console.log('MAGMA data saved to GitHub.');
    });

    return saveQueue;
}

// ==========================================
// MAGMA SYSTEM | CURRENCY
// ==========================================

function balanceKey(guildId, userId) {
    return `${guildId}:${userId}`;
}

function getBalance(guildId, userId) {
    return Number(economy.balances[balanceKey(guildId, userId)] || 0);
}

function setBalance(guildId, userId, amount) {
    economy.balances[balanceKey(guildId, userId)] = Math.max(
        0,
        Math.floor(amount)
    );
}

function formatMoney(amount) {
    return Number(amount || 0).toLocaleString('en-US');
}

function isEconomyAdmin(interaction) {
    return interaction.memberPermissions?.has(
        PermissionFlagsBits.ManageGuild
    ) || interaction.memberPermissions?.has(
        PermissionFlagsBits.Administrator
    );
}

// ==========================================
// MAGMA SYSTEM | PROBOT CONVERSION
// ==========================================

function makeConversionEmbed(request) {
    const statusText =
        request.status === 'pending' ? 'قيد المراجعة' :
        request.status === 'accepted' ? 'تم قبول التحويل' :
        'تم رفض التحويل';

    const color =
        request.status === 'pending' ? 0xF1C40F :
        request.status === 'accepted' ? 0x2ECC71 :
        0xE74C3C;

    return new EmbedBuilder()
        .setColor(color)
        .setTitle('MAGMA | طلب تحويل إلى ProBot')
        .setDescription(
            `**العضو:** <@${request.userId}>\n` +
            `**مبلغ MAGMA:** ${formatMoney(request.amount)}\n` +
            `**ProBot Credits:** ${formatMoney(request.amount / 2)}\n` +
            `**الحالة:** ${statusText}\n` +
            `**رقم الطلب:** \`${request.id}\``
        )
        .setTimestamp(new Date(request.createdAt));
}

function makeConversionButtons(request, disabled = false) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`magma_conversion_accept:${request.id}`)
            .setLabel('قبول التحويل')
            .setStyle(ButtonStyle.Success)
            .setDisabled(disabled),

        new ButtonBuilder()
            .setCustomId(`magma_conversion_reject:${request.id}`)
            .setLabel('رفض التحويل')
            .setStyle(ButtonStyle.Danger)
            .setDisabled(disabled)
    );
}

async function notifyConversionUser(userId, message) {
    const user = await client.users.fetch(userId).catch(() => null);

    if (user) {
        await user.send(message).catch(() => {});
    }
}

async function handleConversionButton(interaction) {
    if (!isEconomyAdmin(interaction)) {
        return interaction.reply({
            content: 'هذا الزر خاص بالإدارة فقط.',
            ephemeral: true
        });
    }

    const [action, requestId] = interaction.customId.split(':');

    const request = conversionRequests.find(
        item => item.id === requestId &&
            item.guildId === interaction.guildId
    );

    if (!request) {
        return interaction.reply({
            content: 'طلب التحويل غير موجود.',
            ephemeral: true
        });
    }

    if (
        request.status !== 'pending' ||
        handlingConversions.has(requestId)
    ) {
        return interaction.reply({
            content: 'تمت معالجة هذا الطلب بالفعل.',
            ephemeral: true
        });
    }

    handlingConversions.add(requestId);

    try {
        await interaction.deferReply({ ephemeral: true });

        if (action === 'magma_conversion_accept') {
            const currentBalance = getBalance(
                request.guildId,
                request.userId
            );

            if (currentBalance < request.amount) {
                request.status = 'rejected';
                request.note = 'رصيد العضو غير كافٍ وقت المراجعة';
                request.reviewedBy = interaction.user.id;
                request.reviewedAt = Date.now();

                await savePersistentData();

                await interaction.message.edit({
                    embeds: [makeConversionEmbed(request)],
                    components: [makeConversionButtons(request, true)]
                }).catch(() => {});

                await notifyConversionUser(
                    request.userId,
                    'تم رفض طلب تحويل MAGMA لأن رصيدك لم يعد كافياً. لم يتم خصم أي مبلغ.'
                );

                return interaction.editReply(
                    'تعذر قبول الطلب؛ رصيد العضو لم يعد كافياً. تم إغلاق الطلب دون خصم.'
                );
            }

            const newBalance = currentBalance - request.amount;

            setBalance(
                request.guildId,
                request.userId,
                newBalance
            );

            request.status = 'accepted';
            request.reviewedBy = interaction.user.id;
            request.reviewedAt = Date.now();

            try {
                await savePersistentData();
            } catch (error) {
                setBalance(
                    request.guildId,
                    request.userId,
                    currentBalance
                );

                request.status = 'pending';
                request.reviewedBy = null;
                request.reviewedAt = null;

                console.error('Conversion acceptance save error:', error);

                return interaction.editReply(
                    'تعذر حفظ التحويل. لم يتم تأكيد العملية، حاول مرة أخرى.'
                );
            }

            await interaction.message.edit({
                embeds: [makeConversionEmbed(request)],
                components: [makeConversionButtons(request, true)]
            }).catch(() => {});

            await notifyConversionUser(
                request.userId,
                `تم قبول طلب تحويل ${formatMoney(request.amount)} MAGMA.\n` +
                `المبلغ المقابل: ${formatMoney(request.amount / 2)} ProBot Credits.\n` +
                'سيتم تسليم الرصيد يدوياً من الإدارة.'
            );

            return interaction.editReply(
                `تم قبول الطلب وخصم ${formatMoney(request.amount)} MAGMA.\n` +
                `المطلوب تسليمه يدوياً: ${formatMoney(request.amount / 2)} ProBot Credits.`
            );
        }

        if (action === 'magma_conversion_reject') {
            request.status = 'rejected';
            request.reviewedBy = interaction.user.id;
            request.reviewedAt = Date.now();

            await savePersistentData();

            await interaction.message.edit({
                embeds: [makeConversionEmbed(request)],
                components: [makeConversionButtons(request, true)]
            }).catch(() => {});

            await notifyConversionUser(
                request.userId,
                'تم رفض طلب تحويل MAGMA الخاص بك. لم يتم خصم أي مبلغ من رصيدك.'
            );

            return interaction.editReply(
                'تم رفض طلب التحويل دون خصم أي رصيد.'
            );
        }

    } finally {
        handlingConversions.delete(requestId);
    }
}

// ==========================================
// MAGMA SYSTEM | GIVEAWAYS
// ==========================================

const finishingGiveaways = new Set();

function makeGiveawayEmbed(giveaway, ended = false) {
    let description;

    if (ended) {
        description =
            `**الجائزة:** ${giveaway.prize}\n` +
            `**عدد المشاركين:** ${giveaway.participants.length}\n` +
            `**الفائزون:** ${
                giveaway.winners?.length
                    ? giveaway.winners.map(id => `<@${id}>`).join('، ')
                    : 'لا يوجد فائزون'
            }`;
    } else {
        description =
            `**الجائزة:** ${giveaway.prize}\n` +
            `**عدد الفائزين:** ${giveaway.winnerCount}\n` +
            `**ينتهي:** <t:${Math.floor(giveaway.endsAt / 1000)}:R>\n` +
            `**المشاركون:** ${giveaway.participants.length}`;
    }

    return new EmbedBuilder()
        .setColor(ended ? 0x777777 : 0x2ECC71)
        .setTitle(ended ? 'انتهى القيفواي' : 'قيفواي MAGMA')
        .setDescription(description)
        .setFooter({ text: `Giveaway ID: ${giveaway.messageId || 'جاري الإنشاء'}` })
        .setTimestamp();
}

function makeGiveawayButton(giveaway, ended = false) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`magma_giveaway_join:${giveaway.messageId}`)
            .setLabel(ended ? 'انتهى القيفواي' : 'دخول القيفواي')
            .setStyle(ended ? ButtonStyle.Secondary : ButtonStyle.Success)
            .setDisabled(ended)
    );
}

async function finishGiveaway(giveaway) {
    if (!giveaway || giveaway.ended) return;
    if (finishingGiveaways.has(giveaway.messageId)) return;

    finishingGiveaways.add(giveaway.messageId);

    try {
        const participants = [...giveaway.participants];

        for (let i = participants.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [participants[i], participants[j]] = [
                participants[j],
                participants[i]
            ];
        }

        giveaway.winners = participants.slice(
            0,
            Math.min(giveaway.winnerCount, participants.length)
        );

        giveaway.ended = true;

        const channel = await client.channels.fetch(
            giveaway.channelId
        ).catch(() => null);

        if (channel && channel.isTextBased()) {
            const message = await channel.messages.fetch(
                giveaway.messageId
            ).catch(() => null);

            if (message) {
                await message.edit({
                    embeds: [makeGiveawayEmbed(giveaway, true)],
                    components: [makeGiveawayButton(giveaway, true)]
                }).catch(console.error);

                if (giveaway.winners.length > 0) {
                    await channel.send({
                        content:
                            `مبروك للفائزين: ${giveaway.winners.map(id => `<@${id}>`).join('، ')}\n` +
                            `الجائزة: **${giveaway.prize}**`,
                        allowedMentions: {
                            users: giveaway.winners
                        }
                    }).catch(console.error);
                } else {
                    await channel.send(
                        `انتهى القيفواي **${giveaway.prize}** ولم يشارك أحد.`
                    ).catch(console.error);
                }
            }
        }

        await savePersistentData();
    } finally {
        finishingGiveaways.delete(giveaway.messageId);
    }
}

async function handleGiveawayButton(interaction) {
    const messageId = interaction.customId.split(':')[1];

    const giveaway = giveaways.find(
        item => item.messageId === messageId
    );

    if (!giveaway || giveaway.ended) {
        return interaction.reply({
            content: 'هذا القيفواي انتهى أو غير موجود.',
            ephemeral: true
        });
    }

    if (giveaway.guildId !== interaction.guildId) {
        return interaction.reply({
            content: 'هذا القيفواي ليس من هذا السيرفر.',
            ephemeral: true
        });
    }

    if (Date.now() >= giveaway.endsAt) {
        await finishGiveaway(giveaway);

        return interaction.reply({
            content: 'انتهى وقت هذا القيفواي.',
            ephemeral: true
        });
    }

    if (giveaway.participants.includes(interaction.user.id)) {
        return interaction.reply({
            content: 'أنت مشارك بالقيفواي بالفعل.',
            ephemeral: true
        });
    }

    giveaway.participants.push(interaction.user.id);

    await savePersistentData();

    await interaction.reply({
        content: 'تم تسجيل مشاركتك بالقيفواي بنجاح.',
        ephemeral: true
    });

    const message = await interaction.channel.messages.fetch(
        messageId
    ).catch(() => null);

    if (message) {
        await message.edit({
            embeds: [makeGiveawayEmbed(giveaway)],
            components: [makeGiveawayButton(giveaway)]
        }).catch(() => {});
    }
}

// ==========================================
// TEMPORARY SYSTEM SETTINGS
// ==========================================

const security = new Map();
const whitelist = new Map();
const securityLogs = new Map();
const ticketSettings = new Map();
const ticketOwners = new Map();
const ticketClaims = new Map();
const systemChannels = new Map();
const spamTracker = new Map();

function getSecurity(guildId) {
    if (!security.has(guildId)) {
        security.set(guildId, {
            enabled: false,
            links: false,
            spam: false
        });
    }

    return security.get(guildId);
}

function getWhitelist(guildId) {
    if (!whitelist.has(guildId)) {
        whitelist.set(guildId, new Set());
    }

    return whitelist.get(guildId);
}

function logSecurity(guildId, text) {
    const logs = securityLogs.get(guildId) || [];

    logs.unshift(`${new Date().toLocaleString('ar')} — ${text}`);
    securityLogs.set(guildId, logs.slice(0, 10));

    const channelId = systemChannels.get(guildId)?.get('سجل_الحماية');
    const channel = client.channels.cache.get(channelId);

    if (channel) {
        channel.send({ content: text }).catch(() => {});
    }
}

function isAdmin(interaction) {
    return interaction.memberPermissions?.has(
        PermissionFlagsBits.Administrator
    );
}

function hasPermission(interaction, permission) {
    return interaction.memberPermissions?.has(permission);
}

async function reply(interaction, content, ephemeral = true) {
    const payload = { content, ephemeral };

    if (interaction.deferred || interaction.replied) {
        return interaction.followUp(payload);
    }

    return interaction.reply(payload);
}

async function getMember(interaction) {
    const user = interaction.options.getUser('عضو');
    if (!user) return null;

    return interaction.guild.members.fetch(user.id).catch(() => null);
}

async function logAction(interaction, action, target, reason = 'بدون سبب') {
    const channelId = systemChannels.get(interaction.guild.id)?.get('سجل_الإدارة');
    const channel = client.channels.cache.get(channelId);

    if (!channel) return;

    const embed = new EmbedBuilder()
        .setColor(0x2ecc71)
        .setTitle('MAGMA SYSTEM | سجل الإدارة')
        .setDescription(
            `**الإجراء:** ${action}\n` +
            `**العضو:** ${target}\n` +
            `**المسؤول:** ${interaction.user}\n` +
            `**السبب:** ${reason}`
        )
        .setTimestamp();

    channel.send({ embeds: [embed] }).catch(() => {});
}

// ==========================================
// READY
// ==========================================

client.once(Events.ClientReady, async () => {
    console.log('==============================');
    console.log('       MAGMA SYSTEM');
    console.log('       STATUS: ONLINE');
    console.log(`Bot: ${client.user.tag}`);
    console.log(`Servers: ${client.guilds.cache.size}`);
    console.log('==============================');

    dataReady = loadPersistentData();
    await dataReady;

    setInterval(async () => {
        const now = Date.now();

        for (const giveaway of giveaways) {
            if (!giveaway.ended && giveaway.endsAt <= now) {
                await finishGiveaway(giveaway);
            }
        }
    }, 15000);
});

// ==========================================
// INTERACTIONS
// ==========================================

client.on(Events.InteractionCreate, async interaction => {
    try {
        await dataReady;

        if (
            interaction.isButton() &&
            (
                interaction.customId.startsWith('magma_conversion_accept:') ||
                interaction.customId.startsWith('magma_conversion_reject:')
            )
        ) {
            return await handleConversionButton(interaction);
        }

        if (
            interaction.isButton() &&
            interaction.customId.startsWith('magma_giveaway_join:')
        ) {
            return await handleGiveawayButton(interaction);
        }

        if (interaction.isButton()) {
            if (interaction.customId === 'magma_ticket_open') {
                const config = ticketSettings.get(interaction.guild.id);

                if (!config) {
                    return reply(interaction, 'نظام التكت غير مضبوط حالياً.');
                }

                const existing = interaction.guild.channels.cache.find(
                    c => c.topic === `magma-ticket:${interaction.user.id}`
                );

                if (existing) {
                    return reply(interaction, `عندك تكت مفتوح بالفعل: ${existing}`);
                }

                await interaction.deferReply({ ephemeral: true });

                const overwrites = [
                    {
                        id: interaction.guild.id,
                        deny: [PermissionFlagsBits.ViewChannel]
                    },
                    {
                        id: interaction.user.id,
                        allow: [
                            PermissionFlagsBits.ViewChannel,
                            PermissionFlagsBits.SendMessages,
                            PermissionFlagsBits.ReadMessageHistory
                        ]
                    },
                    {
                        id: config.roleId,
                        allow: [
                            PermissionFlagsBits.ViewChannel,
                            PermissionFlagsBits.SendMessages,
                            PermissionFlagsBits.ReadMessageHistory
                        ]
                    },
                    {
                        id: client.user.id,
                        allow: [
                            PermissionFlagsBits.ViewChannel,
                            PermissionFlagsBits.SendMessages,
                            PermissionFlagsBits.ManageChannels
                        ]
                    }
                ];

                const ticket = await interaction.guild.channels.create({
                    name: `ticket-${interaction.user.username}`
                        .toLowerCase()
                        .replace(/[^a-z0-9-]/g, '-')
                        .slice(0, 90),
                    type: ChannelType.GuildText,
                    parent: config.categoryId || undefined,
                    topic: `magma-ticket:${interaction.user.id}`,
                    permissionOverwrites: overwrites
                });

                ticketOwners.set(ticket.id, interaction.user.id);

                const row = new ActionRowBuilder().addComponents(
                    new ButtonBuilder()
                        .setCustomId('magma_ticket_close')
                        .setLabel('إغلاق التكت')
                        .setStyle(ButtonStyle.Danger),
                    new ButtonBuilder()
                        .setCustomId('magma_ticket_claim')
                        .setLabel('استلام التكت')
                        .setStyle(ButtonStyle.Success)
                );

                await ticket.send({
                    content: `أهلاً ${interaction.user}، اشرح طلبك وانتظر فريق الدعم <@&${config.roleId}>.`,
                    components: [row]
                });

                return interaction.editReply(`تم فتح تكتك: ${ticket}`);
            }

            if (interaction.customId === 'magma_ticket_close') {
                const ownerId = ticketOwners.get(interaction.channel.id);

                const staff = interaction.memberPermissions?.has(
                    PermissionFlagsBits.ManageChannels
                );

                if (interaction.user.id !== ownerId && !staff) {
                    return reply(interaction, 'فقط صاحب التكت أو الإدارة يقدر يغلقه.');
                }

                await reply(interaction, 'سيتم إغلاق التكت بعد 3 ثوانٍ.');

                setTimeout(() => {
                    interaction.channel.delete().catch(() => {});
                }, 3000);

                return;
            }

            if (interaction.customId === 'magma_ticket_claim') {
                if (!interaction.memberPermissions?.has(
                    PermissionFlagsBits.ManageChannels
                )) {
                    return reply(interaction, 'هذا الزر خاص بفريق الدعم.');
                }

                if (ticketClaims.has(interaction.channel.id)) {
                    return reply(interaction, 'هذا التكت مستلم بالفعل.');
                }

                ticketClaims.set(interaction.channel.id, interaction.user.id);

                return reply(
                    interaction,
                    `تم استلام التكت بواسطة ${interaction.user}.`
                );
            }

            return;
        }

        if (!interaction.isChatInputCommand()) return;

        const name = interaction.commandName;
        const guild = interaction.guild;

        if (!guild) {
            return reply(interaction, 'هذا الأمر يعمل داخل السيرفر فقط.');
        }

        // ==========================================
        // MAGMA CURRENCY COMMANDS
        // ==========================================

        if (name === 'رصيدي') {
            const balance = getBalance(
                guild.id,
                interaction.user.id
            );

            return reply(
                interaction,
                `رصيدك الحالي: **${formatMoney(balance)} MAGMA**`
            );
        }

        if (name === 'تحويل') {
            const target = interaction.options.getUser('عضو', true);
            const amount = interaction.options.getInteger('المبلغ', true);

            if (target.bot || target.id === interaction.user.id) {
                return reply(interaction, 'لا يمكنك تحويل MAGMA لهذا العضو.');
            }

            const senderBalance = getBalance(
                guild.id,
                interaction.user.id
            );

            if (senderBalance < amount) {
                return reply(interaction, 'رصيدك لا يكفي لإتمام التحويل.');
            }

            setBalance(
                guild.id,
                interaction.user.id,
                senderBalance - amount
            );

            setBalance(
                guild.id,
                target.id,
                getBalance(guild.id, target.id) + amount
            );

            await savePersistentData();

            return reply(
                interaction,
                `تم تحويل **${formatMoney(amount)} MAGMA** إلى ${target}.`
            );
        }

        if (name === 'توب_ماغما') {
            const prefix = `${guild.id}:`;

            const top = Object.entries(economy.balances)
                .filter(([key, value]) =>
                    key.startsWith(prefix) && Number(value) > 0
                )
                .sort((a, b) => Number(b[1]) - Number(a[1]))
                .slice(0, 10);

            const description = top.length
                ? top.map(([key, value], index) =>
                    `**${index + 1}.** <@${key.slice(prefix.length)}> — **${formatMoney(value)} MAGMA**`
                ).join('\n')
                : 'لا توجد أرصدة حتى الآن.';

            const embed = new EmbedBuilder()
                .setColor(0xE67E22)
                .setTitle('أفضل 10 أرصدة MAGMA')
                .setDescription(description);

            return interaction.reply({ embeds: [embed] });
        }

        if (name === 'اضافة_ماغما' || name === 'سحب_ماغما') {
            if (!isEconomyAdmin(interaction)) {
                return reply(interaction, 'هذا الأمر للإدارة فقط.');
            }

            const target = interaction.options.getUser('عضو', true);
            const amount = interaction.options.getInteger('المبلغ', true);

            if (target.bot) {
                return reply(interaction, 'لا يمكن تعديل رصيد البوتات.');
            }

            const current = getBalance(guild.id, target.id);

            if (name === 'سحب_ماغما' && current < amount) {
                return reply(
                    interaction,
                    'رصيد العضو أقل من المبلغ المطلوب سحبه.'
                );
            }

            const next = name === 'اضافة_ماغما'
                ? current + amount
                : current - amount;

            setBalance(guild.id, target.id, next);

            await savePersistentData();

            return reply(
                interaction,
                `تم ${name === 'اضافة_ماغما' ? 'إضافة' : 'سحب'} **${formatMoney(amount)} MAGMA** ${
                    name === 'اضافة_ماغما' ? 'إلى' : 'من'
                } ${target}.\nرصيده الآن: **${formatMoney(next)} MAGMA**`
            );
        }

        if (name === 'حساب_بروبوت') {
            const amount = interaction.options.getInteger('المبلغ', true);
            const result = amount / 2;

            return reply(
                interaction,
                `**${formatMoney(amount)} MAGMA** تساوي **${formatMoney(result)} ProBot Credits**.`
            );
        }

        // ==========================================
        // MAGMA | PROBOT CONVERSION REQUEST
        // ==========================================

        if (name === 'تحويل_بروبوت') {
            // الرد مباشرة حتى لا تنتهي مهلة Discord
            await interaction.deferReply({ ephemeral: true });

            const lockKey = `${guild.id}:${interaction.user.id}`;

            if (creatingConversionRequests.has(lockKey)) {
                return interaction.editReply(
                    'طلبك قيد الإرسال بالفعل، انتظر قليلاً.'
                );
            }

            creatingConversionRequests.add(lockKey);

            try {
                const amount = interaction.options.getInteger('المبلغ', true);

                if (!Number.isSafeInteger(amount) || amount <= 0) {
                    return interaction.editReply('المبلغ غير صالح.');
                }

                const currentBalance = getBalance(
                    guild.id,
                    interaction.user.id
                );

                if (currentBalance < amount) {
                    return interaction.editReply(
                        'رصيد MAGMA الخاص بك لا يكفي لهذا التحويل.'
                    );
                }

                const existingRequest = conversionRequests.find(
                    request =>
                        request.guildId === guild.id &&
                        request.userId === interaction.user.id &&
                        request.status === 'pending'
                );

                if (existingRequest) {
                    return interaction.editReply(
                        'لديك طلب تحويل قيد المراجعة بالفعل. انتظر حتى تتم معالجته.'
                    );
                }

                const requestChannel = await client.channels.fetch(
                    CONVERSION_REQUEST_CHANNEL_ID
                ).catch(() => null);

                if (
                    !requestChannel ||
                    !requestChannel.isTextBased() ||
                    requestChannel.guildId !== guild.id
                ) {
                    return interaction.editReply(
                        'روم طلبات التحويل غير موجود أو غير متاح للبوت.'
                    );
                }

                const request = {
                    id: interaction.id,
                    guildId: guild.id,
                    userId: interaction.user.id,
                    amount,
                    status: 'pending',
                    createdAt: Date.now(),
                    reviewedBy: null,
                    reviewedAt: null
                };

                const sentMessage = await requestChannel.send({
                    embeds: [makeConversionEmbed(request)],
                    components: [makeConversionButtons(request)]
                });

                request.channelId = sentMessage.channel.id;
                request.messageId = sentMessage.id;

                conversionRequests.push(request);

                try {
                    await savePersistentData();
                } catch (error) {
                    conversionRequests = conversionRequests.filter(
                        item => item.id !== request.id
                    );

                    economy.conversionRequests = conversionRequests;

                    await sentMessage.delete().catch(() => {});

                    console.error('Conversion request save error:', error);

                    return interaction.editReply(
                        'تم إنشاء الطلب مؤقتاً لكن تعذر حفظه. حاول مرة ثانية.'
                    );
                }

                return interaction.editReply(
                    `تم إرسال طلب التحويل للإدارة بنجاح.\n` +
                    `المبلغ: **${formatMoney(amount)} MAGMA**\n` +
                    `المقابل: **${formatMoney(amount / 2)} ProBot Credits**\n` +
                    'انتظر مراجعة الإدارة.'
                );

            } catch (error) {
                console.error('MAGMA CONVERSION ERROR:', error);

                return interaction.editReply(
                    'حدث خطأ أثناء إرسال طلب التحويل. راجع سجلات البوت.'
                ).catch(() => {});

            } finally {
                creatingConversionRequests.delete(lockKey);
            }
        }

        // ==========================================
        // MAGMA GIVEAWAY COMMANDS
        // ==========================================

        if (name === 'قيفواي') {
            if (!isEconomyAdmin(interaction)) {
                return reply(interaction, 'إنشاء القيفواي متاح للإدارة فقط.');
            }

            const prize = interaction.options.getString('الجائزة', true);
            const minutes = interaction.options.getInteger('المدة', true);
            const winnerCount = interaction.options.getInteger('الفائزين', true);

            await interaction.deferReply({ ephemeral: true });

            const giveaway = {
                guildId: guild.id,
                channelId: interaction.channelId,
                hostId: interaction.user.id,
                prize,
                winnerCount,
                endsAt: Date.now() + minutes * 60 * 1000,
                participants: [],
                winners: [],
                ended: false,
                messageId: null
            };

            const message = await interaction.channel.send({
                embeds: [makeGiveawayEmbed(giveaway)],
                components: [
                    new ActionRowBuilder().addComponents(
                        new ButtonBuilder()
                            .setCustomId('magma_giveaway_pending')
                            .setLabel('جاري تجهيز القيفواي')
                            .setStyle(ButtonStyle.Secondary)
                            .setDisabled(true)
                    )
                ]
            });

            giveaway.messageId = message.id;
            giveaways.push(giveaway);

            await message.edit({
                embeds: [makeGiveawayEmbed(giveaway)],
                components: [makeGiveawayButton(giveaway)]
            });

            await savePersistentData();

            return interaction.editReply(
                `تم إنشاء القيفواي بنجاح.\nمعرف القيفواي: \`${message.id}\``
            );
        }

        if (name === 'انهاء_قيفواي') {
            if (!isEconomyAdmin(interaction)) {
                return reply(interaction, 'إنهاء القيفواي متاح للإدارة فقط.');
            }

            const id = interaction.options.getString('المعرف', true);

            const giveaway = giveaways.find(
                item => item.messageId === id &&
                    item.guildId === guild.id
            );

            if (!giveaway || giveaway.ended) {
                return reply(interaction, 'لم أجد قيفواي فعالاً بهذا المعرف.');
            }

            await finishGiveaway(giveaway);

            return reply(interaction, 'تم إنهاء القيفواي.');
        }

        if (name === 'اعادة_سحب') {
            if (!isEconomyAdmin(interaction)) {
                return reply(interaction, 'إعادة السحب متاحة للإدارة فقط.');
            }

            const id = interaction.options.getString('المعرف', true);

            const giveaway = giveaways.find(
                item => item.messageId === id &&
                    item.guildId === guild.id
            );

            if (!giveaway || !giveaway.ended) {
                return reply(interaction, 'القيفواي غير موجود أو لم ينتهِ بعد.');
            }

            const previousWinners = giveaway.winners || [];

            const eligible = giveaway.participants.filter(
                userId => !previousWinners.includes(userId)
            );

            if (!eligible.length) {
                return reply(
                    interaction,
                    'لا يوجد مشاركون آخرون لإعادة السحب بينهم.'
                );
            }

            const winner = eligible[
                Math.floor(Math.random() * eligible.length)
            ];

            giveaway.winners = [...previousWinners, winner];

            await savePersistentData();

            const channel = await client.channels.fetch(
                giveaway.channelId
            ).catch(() => null);

            if (channel && channel.isTextBased()) {
                await channel.send({
                    content:
                        `تمت إعادة السحب! الفائز الجديد: <@${winner}>\n` +
                        `الجائزة: **${giveaway.prize}**`,
                    allowedMentions: { users: [winner] }
                }).catch(() => {});
            }

            return reply(
                interaction,
                `الفائز الجديد: <@${winner}>`
            );
        }

        const botMember = guild.members.me;
        const reason = interaction.options.getString('السبب') || 'بدون سبب';

        // ==========================================
        // GENERAL COMMANDS
        // ==========================================

        if (name === 'بنق') {
            return reply(
                interaction,
                `سرعة استجابة MAGMA SYSTEM: ${client.ws.ping}ms`
            );
        }

        if (name === 'مساعدة') {
            return reply(
                interaction,
                '**MAGMA SYSTEM — قائمة الأوامر**\n' +
                'الإدارة: تحذير، طرد، حظر، فك_الحظر، مهلة، ازالة_المهلة، مسح، قفل، فتح، تبطيء\n' +
                'الحماية: الحماية، اعدادات_الحماية، منع_الروابط، منع_السبام، القائمة_البيضاء، ازالة_البيضاء، سجل_الحماية، حالة_الحماية\n' +
                'التكت: اعداد_التكت، اغلاق_التكت، استلام_التكت، اضافة_عضو، حذف_عضو\n' +
                'متقدم: اعلان، رسالة_خاصة، تعيين_رتبة، ازالة_رتبة، تعيين_روم، نسخ_الاعدادات، احصائيات_النظام\n' +
                'الأعضاء: ملفي، معلومات_عضو، صورة_عضو، بنر_عضو، اقتراح\n' +
                'المعلومات: مساعدة، بنق، معلومات_السيرفر، معلومات_البوت، عدد_الاعضاء\n' +
                'العملة: رصيدي، تحويل، توب_ماغما، اضافة_ماغما، سحب_ماغما، حساب_بروبوت، تحويل_بروبوت\n' +
                'القيفواي: قيفواي، انهاء_قيفواي، اعادة_سحب'
            );
        }

        if (name === 'معلومات_البوت') {
            return reply(
                interaction,
                `**MAGMA SYSTEM**\nالسيرفرات: ${client.guilds.cache.size}\nعدد الأوامر: 49\nمدة التشغيل: ${Math.floor(client.uptime / 1000)} ثانية`
            );
        }

        if (name === 'معلومات_السيرفر') {
            return reply(
                interaction,
                `**${guild.name}**\nالأعضاء: ${guild.memberCount}\nالمالك: <@${guild.ownerId}>\nتاريخ الإنشاء: <t:${Math.floor(guild.createdTimestamp / 1000)}:D>`
            );
        }

        if (name === 'عدد_الاعضاء') {
            return reply(
                interaction,
                `عدد أعضاء السيرفر: ${guild.memberCount}`
            );
        }

        // ==========================================
        // MEMBER COMMANDS
        // ==========================================

        if (name === 'ملفي' || name === 'معلومات_عضو') {
            const member = name === 'ملفي'
                ? await guild.members.fetch(interaction.user.id)
                : await getMember(interaction);

            if (!member) return reply(interaction, 'ما لقيت العضو.');

            const embed = new EmbedBuilder()
                .setColor(0x5865f2)
                .setTitle(`ملف ${member.user.username}`)
                .setThumbnail(member.user.displayAvatarURL())
                .addFields(
                    { name: 'الاسم', value: member.user.tag },
                    { name: 'المعرف', value: member.id },
                    {
                        name: 'تاريخ إنشاء الحساب',
                        value: `<t:${Math.floor(member.user.createdTimestamp / 1000)}:D>`
                    },
                    {
                        name: 'تاريخ دخول السيرفر',
                        value: member.joinedTimestamp
                            ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:D>`
                            : 'غير معروف'
                    }
                );

            return interaction.reply({
                embeds: [embed],
                ephemeral: true
            });
        }

        if (name === 'صورة_عضو') {
            const user = interaction.options.getUser('عضو') || interaction.user;

            return reply(
                interaction,
                user.displayAvatarURL({ size: 1024 })
            );
        }

        if (name === 'بنر_عضو') {
            const user = await client.users.fetch(
                interaction.options.getUser('عضو')?.id || interaction.user.id,
                { force: true }
            );

            return reply(
                interaction,
                user.bannerURL({ size: 1024 }) || 'هذا الحساب ما عنده بنر.'
            );
        }

        if (name === 'اقتراح') {
            const suggestion = interaction.options.getString('النص');
            const targetId = systemChannels.get(guild.id)?.get('اقتراح');
            const target = client.channels.cache.get(targetId) || interaction.channel;

            const embed = new EmbedBuilder()
                .setTitle('اقتراح جديد')
                .setDescription(suggestion)
                .setFooter({ text: `مقدم الاقتراح: ${interaction.user.tag}` })
                .setColor(0xf1c40f)
                .setTimestamp();

            await target.send({ embeds: [embed] });

            return reply(
                interaction,
                'تم إرسال اقتراحك، شكراً لمشاركتك.'
            );
        }

        // ==========================================
        // MODERATION COMMANDS
        // ==========================================

        const moderationCommands = [
            'تحذير',
            'طرد',
            'حظر',
            'فك_الحظر',
            'مهلة',
            'ازالة_المهلة',
            'مسح',
            'قفل',
            'فتح',
            'تبطيء'
        ];

        if (moderationCommands.includes(name)) {
            if (!hasPermission(interaction, PermissionFlagsBits.ManageGuild)) {
                return reply(
                    interaction,
                    'ما عندك صلاحية استخدام أوامر الإدارة.'
                );
            }

            if (name === 'تحذير') {
                const member = await getMember(interaction);

                if (!member) return reply(interaction, 'العضو غير موجود.');

                await logAction(
                    interaction,
                    'تحذير',
                    member.user.tag,
                    reason
                );

                return reply(
                    interaction,
                    `تم تسجيل تحذير على ${member.user.tag}. السبب: ${reason}`
                );
            }

            if (name === 'طرد' || name === 'حظر') {
                const member = await getMember(interaction);

                if (!member) return reply(interaction, 'العضو غير موجود.');

                if (
                    member.id === interaction.user.id ||
                    member.id === client.user.id
                ) {
                    return reply(
                        interaction,
                        'لا يمكن تنفيذ الأمر على هذا العضو.'
                    );
                }

                if (
                    member.roles.highest.position >=
                    interaction.member.roles.highest.position
                ) {
                    return reply(
                        interaction,
                        'رتبة العضو أعلى من رتبتك أو مساوية لها.'
                    );
                }

                if (name === 'طرد') {
                    if (!botMember.permissions.has(PermissionFlagsBits.KickMembers)) {
                        return reply(interaction, 'البوت يحتاج صلاحية طرد الأعضاء.');
                    }

                    await member.kick(reason);
                } else {
                    if (!botMember.permissions.has(PermissionFlagsBits.BanMembers)) {
                        return reply(interaction, 'البوت يحتاج صلاحية حظر الأعضاء.');
                    }

                    await member.ban({ reason });
                }

                await logAction(
                    interaction,
                    name,
                    member.user.tag,
                    reason
                );

                return reply(
                    interaction,
                    `تم ${name} العضو ${member.user.tag}.`
                );
            }

            if (name === 'فك_الحظر') {
                const id = interaction.options.getString('معرف');

                if (!botMember.permissions.has(PermissionFlagsBits.BanMembers)) {
                    return reply(interaction, 'البوت يحتاج صلاحية فك الحظر.');
                }

                await guild.members.unban(id, reason);

                return reply(interaction, `تم فك الحظر عن ${id}.`);
            }

            if (name === 'مهلة') {
                const member = await getMember(interaction);
                const minutes = interaction.options.getInteger('الدقائق');

                if (!member) return reply(interaction, 'العضو غير موجود.');

                if (!botMember.permissions.has(PermissionFlagsBits.ModerateMembers)) {
                    return reply(interaction, 'البوت يحتاج صلاحية Timeout Members.');
                }

                await member.timeout(minutes * 60 * 1000, reason);

                await logAction(
                    interaction,
                    'مهلة',
                    member.user.tag,
                    reason
                );

                return reply(
                    interaction,
                    `تم إعطاء ${member.user.tag} مهلة ${minutes} دقيقة.`
                );
            }

            if (name === 'ازالة_المهلة') {
                const member = await getMember(interaction);

                if (!member) return reply(interaction, 'العضو غير موجود.');

                await member.timeout(null);

                return reply(
                    interaction,
                    `تمت إزالة المهلة عن ${member.user.tag}.`
                );
            }

            if (name === 'مسح') {
                const amount = interaction.options.getInteger('العدد');

                if (!botMember.permissions.has(PermissionFlagsBits.ManageMessages)) {
                    return reply(interaction, 'البوت يحتاج صلاحية إدارة الرسائل.');
                }

                const deleted = await interaction.channel.bulkDelete(amount, true);

                return reply(
                    interaction,
                    `تم مسح ${deleted.size} رسالة.`
                );
            }

            if (name === 'قفل' || name === 'فتح') {
                if (!botMember.permissions.has(PermissionFlagsBits.ManageChannels)) {
                    return reply(interaction, 'البوت يحتاج صلاحية إدارة القنوات.');
                }

                await interaction.channel.permissionOverwrites.edit(
                    guild.roles.everyone,
                    { SendMessages: name === 'فتح' ? null : false }
                );

                return reply(
                    interaction,
                    name === 'قفل' ? 'تم قفل الروم.' : 'تم فتح الروم.'
                );
            }

            if (name === 'تبطيء') {
                const seconds = interaction.options.getInteger('الثواني');

                await interaction.channel.setRateLimitPerUser(seconds);

                return reply(
                    interaction,
                    `تم ضبط التبطيء على ${seconds} ثانية.`
                );
            }
        }

        // ==========================================
        // SECURITY COMMANDS
        // ==========================================

        if ([
            'الحماية',
            'اعدادات_الحماية',
            'منع_الروابط',
            'منع_السبام',
            'القائمة_البيضاء',
            'ازالة_البيضاء',
            'سجل_الحماية',
            'حالة_الحماية'
        ].includes(name)) {
            if (!hasPermission(interaction, PermissionFlagsBits.ManageGuild)) {
                return reply(
                    interaction,
                    'ما عندك صلاحية إدارة إعدادات الحماية.'
                );
            }

            const config = getSecurity(guild.id);

            if (name === 'الحماية') {
                config.enabled = interaction.options.getBoolean('تشغيل');

                return reply(
                    interaction,
                    `تم ${config.enabled ? 'تشغيل' : 'إيقاف'} نظام الحماية.`
                );
            }

            if (name === 'منع_الروابط') {
                config.links = interaction.options.getBoolean('تشغيل');

                return reply(
                    interaction,
                    `منع الروابط: ${config.links ? 'مفعل' : 'متوقف'}.`
                );
            }

            if (name === 'منع_السبام') {
                config.spam = interaction.options.getBoolean('تشغيل');

                return reply(
                    interaction,
                    `منع السبام: ${config.spam ? 'مفعل' : 'متوقف'}.`
                );
            }

            if (name === 'القائمة_البيضاء') {
                const user = interaction.options.getUser('عضو');

                getWhitelist(guild.id).add(user.id);

                return reply(
                    interaction,
                    `تمت إضافة ${user.tag} للقائمة البيضاء.`
                );
            }

            if (name === 'ازالة_البيضاء') {
                const user = interaction.options.getUser('عضو');

                getWhitelist(guild.id).delete(user.id);

                return reply(
                    interaction,
                    `تمت إزالة ${user.tag} من القائمة البيضاء.`
                );
            }

            if (name === 'سجل_الحماية') {
                const logs = securityLogs.get(guild.id) || [];

                return reply(
                    interaction,
                    logs.length ? logs.join('\n') : 'لا يوجد سجل حماية بعد.'
                );
            }

            if (name === 'حالة_الحماية' || name === 'اعدادات_الحماية') {
                return reply(
                    interaction,
                    `**حالة الحماية**\nالنظام: ${config.enabled ? 'يعمل' : 'متوقف'}\n` +
                    `منع الروابط: ${config.links ? 'مفعل' : 'متوقف'}\n` +
                    `منع السبام: ${config.spam ? 'مفعل' : 'متوقف'}\n` +
                    `القائمة البيضاء: ${getWhitelist(guild.id).size} عضو`
                );
            }
        }

        // ==========================================
        // TICKET COMMANDS
        // ==========================================

        if ([
            'اعداد_التكت',
            'اغلاق_التكت',
            'استلام_التكت',
            'اضافة_عضو',
            'حذف_عضو'
        ].includes(name)) {
            if (name === 'اعداد_التكت') {
                if (!hasPermission(interaction, PermissionFlagsBits.ManageChannels)) {
                    return reply(interaction, 'تحتاج صلاحية إدارة القنوات.');
                }

                const panelChannel = interaction.options.getChannel('روم');
                const supportRole = interaction.options.getRole('رتبة');

                ticketSettings.set(guild.id, {
                    roleId: supportRole.id,
                    categoryId: panelChannel.parentId
                });

                const row = new ActionRowBuilder().addComponents(
                    new ButtonBuilder()
                        .setCustomId('magma_ticket_open')
                        .setLabel('فتح تكت')
                        .setStyle(ButtonStyle.Primary)
                );

                await panelChannel.send({
                    embeds: [
                        new EmbedBuilder()
                            .setTitle('MAGMA SYSTEM | الدعم الفني')
                            .setDescription(
                                'اضغط الزر بالأسفل لفتح تكت والتواصل مع فريق الدعم.'
                            )
                            .setColor(0x5865f2)
                    ],
                    components: [row]
                });

                return reply(interaction, 'تم إعداد لوحة التكت بنجاح.');
            }

            if (name === 'اغلاق_التكت') {
                const owner = ticketOwners.get(interaction.channel.id);

                if (
                    owner !== interaction.user.id &&
                    !hasPermission(interaction, PermissionFlagsBits.ManageChannels)
                ) {
                    return reply(
                        interaction,
                        'هذا الأمر لصاحب التكت أو الإدارة.'
                    );
                }

                await reply(
                    interaction,
                    'سيتم حذف التكت بعد 3 ثوانٍ.'
                );

                setTimeout(
                    () => interaction.channel.delete().catch(() => {}),
                    3000
                );

                return;
            }

            if (name === 'استلام_التكت') {
                if (!hasPermission(interaction, PermissionFlagsBits.ManageChannels)) {
                    return reply(interaction, 'هذا الأمر لفريق الدعم.');
                }

                if (ticketClaims.has(interaction.channel.id)) {
                    return reply(interaction, 'التكت مستلم بالفعل.');
                }

                ticketClaims.set(
                    interaction.channel.id,
                    interaction.user.id
                );

                return reply(interaction, 'تم استلام التكت.');
            }

            const ownerId = ticketOwners.get(interaction.channel.id);

            if (!ownerId) {
                return reply(interaction, 'هذا الروم ليس تكتاً معروفاً.');
            }

            if (!hasPermission(interaction, PermissionFlagsBits.ManageChannels)) {
                return reply(interaction, 'تحتاج صلاحية إدارة القنوات.');
            }

            const member = interaction.options.getUser('عضو');

            if (name === 'اضافة_عضو') {
                await interaction.channel.permissionOverwrites.edit(member.id, {
                    ViewChannel: true,
                    SendMessages: true,
                    ReadMessageHistory: true
                });

                return reply(
                    interaction,
                    `تمت إضافة ${member} للتكت.`
                );
            }

            await interaction.channel.permissionOverwrites.delete(member.id);

            return reply(
                interaction,
                `تم حذف ${member} من التكت.`
            );
        }

        // ==========================================
        // ADVANCED COMMANDS
        // ==========================================

        if (name === 'اعلان') {
            if (!hasPermission(interaction, PermissionFlagsBits.ManageMessages)) {
                return reply(interaction, 'تحتاج صلاحية إدارة الرسائل.');
            }

            const text = interaction.options.getString('النص');
            const channel = interaction.options.getChannel('روم');

            const embed = new EmbedBuilder()
                .setTitle('إعلان MAGMA')
                .setDescription(text)
                .setColor(0x5865f2)
                .setTimestamp();

            await channel.send({ embeds: [embed] });

            return reply(interaction, 'تم إرسال الإعلان.');
        }

        if (name === 'رسالة_خاصة') {
            const text = interaction.options.getString('النص');

            return reply(
                interaction,
                `رسالتك الخاصة:\n${text}`
            );
        }

        if (name === 'تعيين_رتبة' || name === 'ازالة_رتبة') {
            if (!hasPermission(interaction, PermissionFlagsBits.ManageRoles)) {
                return reply(interaction, 'تحتاج صلاحية إدارة الرتب.');
            }

            const member = await getMember(interaction);
            const role = interaction.options.getRole('رتبة');

            if (!member) {
                return reply(interaction, 'العضو غير الموجود.');
            }

            if (role.position >= botMember.roles.highest.position) {
                return reply(
                    interaction,
                    'رتبة البوت يجب أن تكون أعلى من الرتبة المطلوبة.'
                );
            }

            if (name === 'تعيين_رتبة') {
                await member.roles.add(role);
            } else {
                await member.roles.remove(role);
            }

            return reply(
                interaction,
                `تم ${name === 'تعيين_رتبة' ? 'إعطاء' : 'إزالة'} رتبة ${role.name} للعضو.`
            );
        }

        if (name === 'تعيين_روم') {
            if (!isAdmin(interaction)) {
                return reply(
                    interaction,
                    'هذا الأمر للمالك أو الإدارة العليا.'
                );
            }

            const system = interaction.options.getString('النظام');
            const channel = interaction.options.getChannel('روم');

            if (!systemChannels.has(guild.id)) {
                systemChannels.set(guild.id, new Map());
            }

            systemChannels.get(guild.id).set(system, channel.id);

            return reply(
                interaction,
                `تم تعيين ${channel} لنظام ${system}.`
            );
        }

        if (name === 'نسخ_الاعدادات') {
            if (!isAdmin(interaction)) {
                return reply(interaction, 'هذا الأمر للمالك فقط.');
            }

            const config = getSecurity(guild.id);

            return reply(
                interaction,
                `**ملخص إعدادات MAGMA**\n` +
                `الحماية: ${config.enabled}\n` +
                `الروابط: ${config.links}\n` +
                `السبام: ${config.spam}\n` +
                `القنوات المعينة: ${systemChannels.get(guild.id)?.size || 0}\n` +
                `ملاحظة: هذا ملخص مؤقت، وليس ملف نسخ احتياطي دائم.`
            );
        }

        if (name === 'احصائيات_النظام') {
            return reply(
                interaction,
                `**إحصائيات MAGMA SYSTEM**\n` +
                `السيرفر: ${guild.name}\n` +
                `الأعضاء: ${guild.memberCount}\n` +
                `القنوات: ${guild.channels.cache.size}\n` +
                `الرتب: ${guild.roles.cache.size}\n` +
                `التكتات المفتوحة المعروفة: ${ticketOwners.size}`
            );
        }

    } catch (error) {
        console.error('Command Error:', error);

        if (interaction.isRepliable()) {
            const message =
                'صار خطأ أثناء تنفيذ الأمر. تأكد من صلاحيات البوت وإعدادات الروم.';

            if (interaction.deferred || interaction.replied) {
                await interaction.followUp({
                    content: message,
                    ephemeral: true
                }).catch(() => {});
            } else {
                await interaction.reply({
                    content: message,
                    ephemeral: true
                }).catch(() => {});
            }
        }
    }
});

// ==========================================
// MAGMA SYSTEM | AI CHAT
// ==========================================

const aiMemory = new Map();

const GROQ_API_KEY = process.env.GROQ_API_KEY;
const CREATOR_ID = process.env.CREATOR_ID;

client.on(Events.MessageCreate, async message => {
    try {
        if (!message.guild || message.author.bot) return;
        if (!GROQ_API_KEY) return;

        const mentioned = message.mentions.has(client.user);

        let repliedToBot = false;

        if (message.reference?.messageId) {
            const repliedMessage = await message.channel.messages
                .fetch(message.reference.messageId)
                .catch(() => null);

            repliedToBot = repliedMessage?.author.id === client.user.id;
        }

        if (!mentioned && !repliedToBot) return;

        const content = message.content
            .replace(new RegExp(`<@!?${client.user.id}>`, 'g'), '')
            .trim();

        if (!content) {
            return message.reply('هلا بيك، شنو تحتاج؟');
        }

        const memoryKey = `${message.channel.id}:${message.author.id}`;

        if (!aiMemory.has(memoryKey)) {
            aiMemory.set(memoryKey, []);
        }

        const history = aiMemory.get(memoryKey);

        if (
            CREATOR_ID &&
            /من صنعك|منو صنعك|من مطورك|من برمجك/i.test(content)
        ) {
            return message.reply(
                `تم تطويري بواسطة <@${CREATOR_ID}>.`
            );
        }

        await message.channel.sendTyping();

        const messages = [
            {
                role: 'system',
                content:
                    'أنت مساعد ذكي داخل بوت MAGMA SYSTEM في ديسكورد. ' +
                    'تحدث باللهجة العراقية الطبيعية، وكن مختصراً وواضحاً ومفيداً. ' +
                    'لا تكرر الردود ولا تتكلم بطريقة روبوتية. ' +
                    'أجب عن أسئلة الأعضاء بشكل طبيعي.'
            },
            ...history,
            {
                role: 'user',
                content
            }
        ];

        const response = await fetch(
            'https://api.groq.com/openai/v1/chat/completions',
            {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${GROQ_API_KEY}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    model: 'openai/gpt-oss-20b',
                    messages,
                    temperature: 0.7,
                    max_tokens: 700
                })
            }
        );

        if (!response.ok) {
            const error = await response.text();
            console.error('AI API Error:', error);
            return message.reply('صار خطأ بالذكاء الاصطناعي، حاول بعد شوي.');
        }

        const data = await response.json();

        const answer = data.choices?.[0]?.message?.content?.trim();

        if (!answer) {
            return message.reply('ما قدرت أجهز رد حالياً.');
        }

        history.push(
            { role: 'user', content },
            { role: 'assistant', content: answer }
        );

        if (history.length > 20) {
            history.splice(0, history.length - 20);
        }

        await message.reply({
            content: answer.slice(0, 2000),
            allowedMentions: { repliedUser: false }
        });

    } catch (error) {
        console.error('MAGMA AI Error:', error);
    }
});

// ==========================================
// MAGMA SYSTEM | LOGIN
// ==========================================

const DISCORD_TOKEN = process.env.DISCORD_TOKEN;

if (!DISCORD_TOKEN) {
    console.error('ERROR: DISCORD_TOKEN is missing!');
    process.exit(1);
}

client.login(DISCORD_TOKEN)
    .then(() => {
        console.log('MAGMA SYSTEM login successful.');
    })
    .catch(error => {
        console.error('MAGMA SYSTEM login failed:', error);
        process.exit(1);
    });
