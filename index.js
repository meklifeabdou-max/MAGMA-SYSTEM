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
const CONVERSION_SUCCESS_CHANNEL_ID = '1577008298387836988';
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

            // إعلان القبول في روم مستقلة عن روم طلبات التحويل
            const successChannel = await client.channels
                .fetch(CONVERSION_SUCCESS_CHANNEL_ID)
                .catch(() => null);

            if (
                successChannel &&
                successChannel.isTextBased() &&
                successChannel.guildId === request.guildId
            ) {
                const successEmbed = new EmbedBuilder()
                    .setColor(0x2ECC71)
                    .setTitle('تم قبول عملية تحويل MAGMA')
                    .setDescription(
                        `**العضو:** <@${request.userId}>\\n` +
                        `**المبلغ المحوّل:** ${formatMoney(request.amount)} MAGMA\\n` +
                        `**المقابل:** ${formatMoney(request.amount / 2)} ProBot Credits\\n` +
                        '**الحالة:** بانتظار التسليم اليدوي من الإدارة'
                    )
                    .setTimestamp();

                await successChannel.send({
                    embeds: [successEmbed],
                    allowedMentions: { users: [request.userId] }
                }).catch(error => {
                    console.error('Conversion success announcement error:', error);
                });
            } else {
                console.error(
                    'Conversion success channel not found, not text-based, or belongs to another server.'
                );
            }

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
    const prize = formatMoney(giveaway.prizeAmount || 0);

    const description = ended
        ? `**الجائزة الإجمالية:** ${prize} MAGMA\n` +
          `**عدد المشاركين:** ${giveaway.participants.length}\n` +
          `**الفائزون:** ${
              giveaway.winners?.length
                  ? giveaway.winners.map(id => `<@${id}>`).join('، ')
                  : 'لا يوجد فائزون'
          }\n` +
          `**حالة التوزيع:** ${
              giveaway.rewardDistributed ? 'تم توزيع الجوائز' : 'لم يتم التوزيع'
          }`
        : `**الجائزة:** ${prize} MAGMA\n` +
          `**عدد الفائزين:** ${giveaway.winnerCount}\n` +
          `**ينتهي:** <t:${Math.floor(giveaway.endsAt / 1000)}:R>\n` +
          `**المشاركون:** ${giveaway.participants.length}`;

    return new EmbedBuilder()
        .setColor(ended ? 0x777777 : 0x2ECC71)
        .setTitle(ended ? 'انتهى القيفواي' : 'قيفواي MAGMA')
        .setDescription(description)
        .setFooter({
            text: `Giveaway ID: ${giveaway.messageId || 'جاري الإنشاء'}`
        })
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

    const oldWinners = [...(giveaway.winners || [])];
    const oldEnded = giveaway.ended;
    const oldDistributed = giveaway.rewardDistributed;
    const oldPayouts = giveaway.payouts
        ? { ...giveaway.payouts }
        : {};

    const changedBalances = [];

    try {
        const participants = [...new Set(giveaway.participants || [])];

        for (let i = participants.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [participants[i], participants[j]] =
                [participants[j], participants[i]];
        }

        const winners = participants.slice(
            0,
            Math.min(giveaway.winnerCount, participants.length)
        );        giveaway.winners = winners;
        giveaway.payouts = {};

        const totalPrize = Math.max(
            0,
            Math.floor(Number(giveaway.prizeAmount) || 0)
        );

        if (winners.length > 0 && totalPrize > 0) {
            const baseShare = Math.floor(totalPrize / winners.length);
            let remainder = totalPrize % winners.length;

            for (const winnerId of winners) {
                const amount = baseShare + (remainder > 0 ? 1 : 0);

                if (remainder > 0) remainder--;

                const oldBalance = getBalance(
                    giveaway.guildId,
                    winnerId
                );

                changedBalances.push({
                    userId: winnerId,
                    oldBalance
                });

                setBalance(
                    giveaway.guildId,
                    winnerId,
                    oldBalance + amount
                );

                giveaway.payouts[winnerId] = amount;
            }
        }

        giveaway.ended = true;
        giveaway.rewardDistributed = true;
        giveaway.endedAt = Date.now();

        await savePersistentData();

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
            }

            if (winners.length > 0) {
                const winnerText = winners.map(id =>
                    `<@${id}> — **${formatMoney(giveaway.payouts[id])} MAGMA**`
                ).join('\n');

                await channel.send({
                    content:
                        `انتهى القيفواي! مبروك للفائزين:\n${winnerText}\n` +
                        `**إجمالي الجائزة:** ${formatMoney(totalPrize)} MAGMA`,
                    allowedMentions: { users: winners }
                }).catch(console.error);
            } else {
                await channel.send(
                    'انتهى القيفواي ولم يشارك أحد، لذلك لم يتم توزيع الجائزة.'
                ).catch(() => {});
            }
        }
    } catch (error) {
        for (const item of changedBalances) {
            setBalance(
                giveaway.guildId,
                item.userId,
                item.oldBalance
            );
        }

        giveaway.winners = oldWinners;
        giveaway.ended = oldEnded;
        giveaway.rewardDistributed = oldDistributed;
        giveaway.payouts = oldPayouts;

        console.error('Giveaway finish error:', error);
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

    try {
        await savePersistentData();
    } catch (error) {
        giveaway.participants = giveaway.participants.filter(
            id => id !== interaction.user.id
        );

        console.error('Giveaway participation save error:', error);

        return interaction.reply({
            content: 'تعذر حفظ مشاركتك، حاول مرة ثانية.',
            ephemeral: true
        });
    }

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

            if (
                !Number.isSafeInteger(amount) ||
                amount <= 0 ||
                target.bot ||
                target.id === interaction.user.id
            ) {
                return reply(interaction, 'معلومات التحويل غير صالحة.');
            }

            const senderBalance = getBalance(
                guild.id,
                interaction.user.id
            );

            if (senderBalance < amount) {
                return reply(interaction, 'رصيدك لا يكفي لإتمام التحويل.');
            }

            const oldSender = senderBalance;
            const oldTarget = getBalance(guild.id, target.id);

            setBalance(guild.id, interaction.user.id, oldSender - amount);
            setBalance(guild.id, target.id, oldTarget + amount);

            try {
                await savePersistentData();
            } catch (error) {
                setBalance(guild.id, interaction.user.id, oldSender);
                setBalance(guild.id, target.id, oldTarget);
                console.error('Currency transfer save error:', error);

                return reply(interaction, 'تعذر حفظ التحويل. حاول مرة ثانية.');
            }            return reply(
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

            if (target.bot || !Number.isSafeInteger(amount) || amount <= 0) {
                return reply(interaction, 'العضو أو المبلغ غير صالح.');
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

            try {
                await savePersistentData();
            } catch (error) {
                setBalance(guild.id, target.id, current);
                console.error('Balance update error:', error);

                return reply(interaction, 'تعذر حفظ تعديل الرصيد.');
            }

            return reply(
                interaction,
                `تم ${name === 'اضافة_ماغما' ? 'إضافة' : 'سحب'} **${formatMoney(amount)} MAGMA** ${
                    name === 'اضافة_ماغما' ? 'إلى' : 'من'
                } ${target}.\nرصيده الآن: **${formatMoney(next)} MAGMA**`
            );
        }

        if (name === 'حساب_بروبوت') {
            const amount = interaction.options.getInteger('المبلغ', true);

            if (!Number.isSafeInteger(amount) || amount <= 0) {
                return reply(interaction, 'المبلغ غير صالح.');
            }

            return reply(
                interaction,
                `**${formatMoney(amount)} MAGMA** تساوي **${formatMoney(amount / 2)} ProBot Credits**.`
            );
        }

        // ==========================================
        // MAGMA | PROBOT CONVERSION REQUEST
        // ==========================================

        if (name === 'تحويل_بروبوت') {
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

            const prizeAmount = interaction.options.getInteger('المبلغ', true);
            const minutes = interaction.options.getInteger('المدة', true);
            const winnerCount = interaction.options.getInteger('الفائزين', true);

            if (
                !Number.isSafeInteger(prizeAmount) ||
                prizeAmount <= 0 ||
                minutes <= 0 ||
                winnerCount <= 0
            ) {
                return reply(
                    interaction,
                    'تأكد من أن المبلغ والمدة وعدد الفائزين أكبر من صفر.'
                );
            }

            await interaction.deferReply({ ephemeral: true });

            const giveaway = {
                guildId: guild.id,
                channelId: interaction.channelId,
                hostId: interaction.user.id,
                prizeAmount,
                winnerCount,
                endsAt: Date.now() + minutes * 60 * 1000,
                participants: [],
                winners: [],
                payouts: {},
                rewardDistributed: false,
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

            try {
                await message.edit({
                    embeds: [makeGiveawayEmbed(giveaway)],
                    components: [makeGiveawayButton(giveaway)]
                });

                await savePersistentData();
            } catch (error) {
                giveaways = giveaways.filter(
                    item => item.messageId !== message.id
                );

                await message.delete().catch(() => {});

                console.error('Giveaway creation error:', error);

                return interaction.editReply(
                    'تعذر حفظ القيفواي. حاول مرة ثانية.'
                );
            }

            return interaction.editReply(
                `تم إنشاء القيفواي بنجاح.\n` +
                `الجائزة: **${formatMoney(prizeAmount)} MAGMA**\n` +
                `عدد الفائزين: **${winnerCount}**\n` +
                `معرف القيفواي: \`${message.id}\``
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

            return reply(
                interaction,
                giveaway.ended
                    ? 'تم إنهاء القيفواي وتوزيع الجوائز.'
                    : 'تعذر إنهاء القيفواي. راجع سجلات البوت.'
            );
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

            if (!giveaway || !giveaway.ended || !giveaway.rewardDistributed) {
                return reply(
                    interaction,
                    'القيفواي غير موجود أو لم يتم توزيع جائزته.'
                );
            }

            const previousWinners = [...(giveaway.winners || [])];

            const eligible = giveaway.participants.filter(
                userId => !previousWinners.includes(userId)
            );

            if (!eligible.length) {
                return reply(
                    interaction,
                    'لا يوجد مشاركون آخرون لإعادة السحب بينهم.'
                );
            }

            const oldWinner = previousWinners[previousWinners.length - 1];

            if (!oldWinner) {
                return reply(interaction, 'لا يوجد فائز سابق لاستبداله.');
            }

            const oldAmount = Number(giveaway.payouts?.[oldWinner] || 0);

            if (oldAmount <= 0) {
                return reply(interaction, 'تعذر تحديد حصة الفائز السابق.');
            }

            const oldBalance = getBalance(guild.id, oldWinner);

            if (oldBalance < oldAmount) {
                return reply(
                    interaction,
                    'لا يمكن إعادة السحب؛ الفائز السابق لم يعد يملك كامل حصته من الجائزة.'
                );
            }

            const winner = eligible[
                Math.floor(Math.random() * eligible.length)
            ];

            const newBalance = getBalance(guild.id, winner);

            const oldWinners = [...giveaway.winners];
            const oldPayouts = { ...giveaway.payouts };

            setBalance(guild.id, oldWinner, oldBalance - oldAmount);
            setBalance(guild.id, winner, newBalance + oldAmount);

            giveaway.winners = previousWinners.slice(0, -1).concat(winner);

            delete giveaway.payouts[oldWinner];
            giveaway.payouts[winner] = oldAmount;

            try {
                await savePersistentData();
            } catch (error) {
                setBalance(guild.id, oldWinner, oldBalance);
                setBalance(guild.id, winner, newBalance);

                giveaway.winners = oldWinners;
                giveaway.payouts = oldPayouts;

                console.error('Giveaway reroll save error:', error);

                return reply(
                    interaction,
                    'تعذر حفظ إعادة السحب. لم يتم اعتماد التغيير.'
                );
            }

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
                    }).catch(() => {});
                }

                await channel.send({
                    content:
                        `تمت إعادة السحب!\n` +
                        `الفائز الجديد: <@${winner}>\n` +
                        `الجائزة المحولة: **${formatMoney(oldAmount)} MAGMA**`,
                    allowedMentions: { users: [winner] }
                }).catch(() => {});
            }

            return reply(
                interaction,
                `الفائز الجديد: <@${winner}>\nتم تحويل حصته: **${formatMoney(oldAmount)} MAGMA**`
            );
        }
    } catch (error) {
        console.error('Interaction error:', error);

        if (
            interaction.isRepliable() &&
            !interaction.replied &&
            !interaction.deferred
        ) {
            await interaction.reply({
                content: 'صار خطأ أثناء تنفيذ الأمر.',
                ephemeral: true
            }).catch(() => {});
        }
    }
});

client.login(process.env.DISCORD_TOKEN);
