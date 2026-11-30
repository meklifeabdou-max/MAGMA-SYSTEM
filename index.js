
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
        return Promise.resolve();
    }

    saveQueue = saveQueue.then(async () => {
        economy.conversionRequests = conversionRequests;

        await writeGitHubJson('data.json', economy);
        await writeGitHubJson('giveaways.json', giveaways);

        console.log('MAGMA data saved to GitHub.');
    }).catch(error => {
        console.error('MAGMA save error:', error);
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

            await savePersistentData();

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

        // خلط المشاركين لاختيار الفائزين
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

const handledAiMessages = new Set();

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
