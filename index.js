
const {
    Client,
    GatewayIntentBits,
    Partials,
    Events,
    EmbedBuilder,
    PermissionFlagsBits,
    ChannelType,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle
} = require('discord.js');

// ==========================================
// MAGMA SYSTEM | CLIENT
// ==========================================

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildInvites,
        GatewayIntentBits.GuildMessageReactions
    ],
    partials: [
        Partials.Message,
        Partials.Channel,
        Partials.Reaction
    ]
});

// ==========================================
// MAGMA SYSTEM | SETTINGS
// ==========================================

const CONVERSION_REQUEST_CHANNEL_ID = '1576911862379970560';
const ADS_AND_SUCCESS_CHANNEL_ID = '1577008298387836988';

const INVITE_REWARD = 30000000;
const GIVEAWAY_EMOJI = '🎉';
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-20b';

// ==========================================
// MAGMA SYSTEM | STORAGE
// ==========================================

let economy = {
    balances: {},
    conversionRequests: [],
    invites: {}
};

let giveaways = [];
let conversionRequests = [];

const handlingConversions = new Set();
const creatingConversionRequests = new Set();
const finishingGiveaways = new Set();
const inviteCache = new Map();
const aiHistory = new Map();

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
        throw new Error('GitHub environment variables are missing.');
    }

    economy = await readGitHubJson('data.json', {
        balances: {},
        conversionRequests: [],
        invites: {}
    });

    giveaways = await readGitHubJson('giveaways.json', []);

    if (!economy || typeof economy !== 'object') {
        economy = {
            balances: {},
            conversionRequests: [],
            invites: {}
        };
    }

    if (!economy.balances) economy.balances = {};
    if (!economy.invites) economy.invites = {};

    if (!Array.isArray(economy.conversionRequests)) {
        economy.conversionRequests = [];
    }

    if (!Array.isArray(giveaways)) giveaways = [];

    conversionRequests = economy.conversionRequests;

    // توافق مع بيانات القيفواي القديمة
    for (const giveaway of giveaways) {
        if (!Array.isArray(giveaway.participants)) {
            giveaway.participants = [];
        }

        if (!Array.isArray(giveaway.winners)) {
            giveaway.winners = [];
        }

        if (!giveaway.payouts) giveaway.payouts = {};
    }

    console.log('MAGMA data loaded from GitHub.');
}

function savePersistentData() {
    if (!GITHUB_TOKEN || !GITHUB_REPOSITORY) {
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
    return Number(
        economy.balances[balanceKey(guildId, userId)] || 0
    );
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

function parseDuration(value) {
    const match = /^(\d+)(s|m|h|d)$/i.exec(
        String(value).trim()
    );

    if (!match) return null;

    const amount = Number(match[1]);

    const multipliers = {
        s: 1000,
        m: 60 * 1000,
        h: 60 * 60 * 1000,
        d: 24 * 60 * 60 * 1000
    };

    const duration = amount * multipliers[match[2].toLowerCase()];

    if (
        !Number.isSafeInteger(duration) ||
        duration < 1000 ||
        duration > 30 * 24 * 60 * 60 * 1000
    ) {
        return null;
    }

    return duration;
}

// ==========================================
// MAGMA SYSTEM | INVITES
// ==========================================

function getInviteData(guildId, userId) {
    if (!economy.invites) economy.invites = {};

    const key = `${guildId}:${userId}`;

    if (!economy.invites[key]) {
        economy.invites[key] = {
            invitedUsers: [],
            claimedUsers: []
        };
    }

    const data = economy.invites[key];

    if (!Array.isArray(data.invitedUsers)) {
        data.invitedUsers = [];
    }

    if (!Array.isArray(data.claimedUsers)) {
        data.claimedUsers = [];
    }

    return data;
}

function getUnclaimedInvites(guildId, userId) {
    const data = getInviteData(guildId, userId);

    return data.invitedUsers.filter(
        id => !data.claimedUsers.includes(id)
    );
}

async function refreshInviteCache(guild) {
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
            `Invite cache error in ${guild.name}:`,
            error.message
        );
    }
}

client.on(Events.GuildMemberAdd, async member => {
    if (member.user.bot) return;

    try {
        const oldInvites = inviteCache.get(member.guild.id);

        const newInvites = await member.guild.invites.fetch();

        const usedInvites = newInvites
            .filter(invite => {
                const oldUses = oldInvites?.get(invite.code) || 0;
                return (invite.uses || 0) > oldUses;
            })
            .sort((a, b) => (b.uses || 0) - (a.uses || 0));

        inviteCache.set(
            member.guild.id,
            new Map(
                newInvites.map(invite => [
                    invite.code,
                    invite.uses || 0
                ])
            )
        );

        const usedInvite = usedInvites.first();

        if (!usedInvite || !usedInvite.inviter) return;

        const inviterId = usedInvite.inviter.id;

        if (
            inviterId === member.id ||
            usedInvite.inviter.bot
        ) return;

        const data = getInviteData(
            member.guild.id,
            inviterId
        );

        // لا تحتسب العضو نفسه أكثر من مرة
        if (data.invitedUsers.includes(member.id)) return;

        data.invitedUsers.push(member.id);

        await savePersistentData();

        console.log(
            `${member.user.tag} invited by ${usedInvite.inviter.tag}`
        );

    } catch (error) {
        console.error('Invite tracking error:', error);
    }
});

async function handleInviteClaim(interaction) {
    const data = getInviteData(
        interaction.guildId,
        interaction.user.id
    );

    const unclaimed = getUnclaimedInvites(
        interaction.guildId,
        interaction.user.id
    );

    if (!unclaimed.length) {
        return interaction.reply({
            content: 'ليس لديك مكافآت إنفايت متاحة للاستلام.',
            ephemeral: true
        });
    }

    const reward = unclaimed.length * INVITE_REWARD;
    const oldBalance = getBalance(
        interaction.guildId,
        interaction.user.id
    );

    const oldClaimed = [...data.claimedUsers];

    data.claimedUsers.push(...unclaimed);

    setBalance(
        interaction.guildId,
        interaction.user.id,
        oldBalance + reward
    );

    try {
        await savePersistentData();
    } catch (error) {
        data.claimedUsers = oldClaimed;

        setBalance(
            interaction.guildId,
            interaction.user.id,
            oldBalance
        );

        console.error('Invite claim save error:', error);

        return interaction.reply({
            content: 'تعذر حفظ المكافأة. حاول مرة ثانية.',
            ephemeral: true
        });
    }

    return interaction.update({
        content:
            `تم استلام مكافأتك بنجاح!\n` +
            `عدد الدعوات: **${unclaimed.length}**\n` +
            `المكافأة: **${formatMoney(reward)} MAGMA**`,
        embeds: [],
        components: []
    });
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
                    'تعذر قبول الطلب؛ رصيد العضو لم يعد كافياً.'
                );
            }

            setBalance(
                request.guildId,
                request.userId,
                currentBalance - request.amount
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

                console.error('Conversion save error:', error);

                return interaction.editReply(
                    'تعذر حفظ التحويل. لم يتم تأكيد العملية.'
                );
            }

            await interaction.message.edit({
                embeds: [makeConversionEmbed(request)],
                components: [makeConversionButtons(request, true)]
            }).catch(() => {});

            // نفس روم الإعلانات
            const successChannel = await client.channels.fetch(
                ADS_AND_SUCCESS_CHANNEL_ID
            ).catch(() => null);

            if (
                successChannel &&
                successChannel.isTextBased() &&
                successChannel.guildId === request.guildId
            ) {
                const embed = new EmbedBuilder()
                    .setColor(0x2ECC71)
                    .setTitle('تم قبول عملية تحويل MAGMA')
                    .setDescription(
                        `**العضو:** <@${request.userId}>\n` +
                        `**المبلغ المحوّل:** ${formatMoney(request.amount)} MAGMA\n` +
                        `**المقابل:** ${formatMoney(request.amount / 2)} ProBot Credits\n` +
                        '**الحالة:** بانتظار التسليم اليدوي من الإدارة'
                    )
                    .setTimestamp();

                await successChannel.send({
                    embeds: [embed],
                    allowedMentions: { users: [request.userId] }
                }).catch(console.error);
            }


// إعلان نجاح التحويل برسالة عادية
const successChannel = await client.channels.fetch(
    ADS_AND_SUCCESS_CHANNEL_ID
).catch(() => null);

if (
    successChannel &&
    successChannel.isTextBased() &&
    successChannel.guildId === request.guildId
) {
    await successChannel.send({
        content:
            `🎉 **${formatMoney(request.amount)} MAGMA** ` +
            `تم بنجاح تحويلها للعضو <@${request.userId}> ` +
            `مقابل **${formatMoney(request.amount / 2)} ProBot Credits**.`,
        allowedMentions: {
            users: [request.userId]
        }
    });
}

            );

            return interaction.editReply(
                `تم قبول الطلب وخصم ${formatMoney(request.amount)} MAGMA.\n` +
                `المطلوب تسليمه: ${formatMoney(request.amount / 2)} ProBot Credits.`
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
                'تم رفض طلب تحويل MAGMA الخاص بك. لم يتم خصم أي مبلغ.'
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
// MAGMA SYSTEM | GIVEAWAYS BY REACTION
// ==========================================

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
          `**المشاركون:** ${giveaway.participants.length}\n\n` +
          `اضغط على ${GIVEAWAY_EMOJI} للدخول في السحب!`;

    return new EmbedBuilder()
        .setColor(ended ? 0x777777 : 0xE67E22)
        .setTitle(ended ? 'انتهى قيفواي MAGMA' : 'MAGMA GIVEAWAY')
        .setDescription(description)
        .setFooter({
            text: `Giveaway ID: ${giveaway.messageId || 'جاري الإنشاء'}`
        })
        .setTimestamp();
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
        embeds: [makeGiveawayEmbed(giveaway, giveaway.ended)],
        components: []
    }).catch(() => {});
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

    if (!reaction) {
        giveaway.participants = [];
        return;
    }

    const users = await reaction.users.fetch();

    giveaway.participants = users
        .filter(user => !user.bot)
        .map(user => user.id);
}

async function finishGiveaway(giveaway) {
    if (!giveaway || giveaway.ended) return;
    if (finishingGiveaways.has(giveaway.messageId)) return;

    finishingGiveaways.add(giveaway.messageId);

    const oldWinners = [...(giveaway.winners || [])];
    const oldParticipants = [...(giveaway.participants || [])];
    const oldEnded = giveaway.ended;
    const oldDistributed = giveaway.rewardDistributed;
    const oldPayouts = { ...giveaway.payouts };

    const changedBalances = [];

    try {
        // قراءة المشاركين من الرياكشن نفسه
        await syncGiveawayParticipants(giveaway);

        const participants = [...new Set(giveaway.participants)];

        for (let i = participants.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));

            [participants[i], participants[j]] =
                [participants[j], participants[i]];
        }

        const winners = participants.slice(
            0,
            Math.min(giveaway.winnerCount, participants.length)
        );

        giveaway.winners = winners;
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

        await updateGiveawayMessage(giveaway);

        const channel = await client.channels.fetch(
            giveaway.channelId
        ).catch(() => null);

        if (channel && channel.isTextBased()) {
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
        giveaway.participants = oldParticipants;
        giveaway.ended = oldEnded;
        giveaway.rewardDistributed = oldDistributed;
        giveaway.payouts = oldPayouts;

        console.error('Giveaway finish error:', error);
    } finally {
        finishingGiveaways.delete(giveaway.messageId);
    }
}

// إضافة مشارك عند وضع رياكشن
client.on(Events.MessageReactionAdd, async (reaction, user) => {
    try {
        if (user.bot) return;

        if (reaction.partial) {
            reaction = await reaction.fetch();
        }

        if (reaction.message.partial) {
            await reaction.message.fetch();
        }

        if (reaction.emoji.name !== GIVEAWAY_EMOJI) return;

        const giveaway = giveaways.find(
            item => item.messageId === reaction.message.id
        );

        if (!giveaway || giveaway.ended) return;

        if (Date.now() >= giveaway.endsAt) {
            await finishGiveaway(giveaway);
            return;
        }

        if (!giveaway.participants.includes(user.id)) {
            giveaway.participants.push(user.id);

            await savePersistentData();
            await updateGiveawayMessage(giveaway);
        }
    } catch (error) {
        console.error('Giveaway reaction add error:', error);
    }
});

// إزالة مشارك عند إزالة الرياكشن
client.on(Events.MessageReactionRemove, async (reaction, user) => {
    try {
        if (user.bot) return;

        if (reaction.partial) {
            reaction = await reaction.fetch();
        }

        if (reaction.message.partial) {
            await reaction.message.fetch();
        }

        if (reaction.emoji.name !== GIVEAWAY_EMOJI) return;

        const giveaway = giveaways.find(
            item => item.messageId === reaction.message.id
        );

        if (!giveaway || giveaway.ended) return;

        giveaway.participants = giveaway.participants.filter(
            id => id !== user.id
        );

        await savePersistentData();
        await updateGiveawayMessage(giveaway);

    } catch (error) {
        console.error('Giveaway reaction remove error:', error);
    }
});

// ==========================================
// MAGMA SYSTEM | TICKETS
// ==========================================

const ticketSettings = new Map();
const ticketOwners = new Map();
const ticketClaims = new Map();

async function handleTicketButton(interaction) {
    if (interaction.customId === 'magma_ticket_open') {
        const config = ticketSettings.get(interaction.guild.id);

        if (!config) {
            return reply(interaction, 'نظام التكت غير مضبوط حالياً.');
        }

        const existing = interaction.guild.channels.cache.find(
            channel => channel.topic === `magma-ticket:${interaction.user.id}`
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
        const ownerId =
            ticketOwners.get(interaction.channel.id) ||
            interaction.channel.topic?.replace('magma-ticket:', '');

        const staff = interaction.memberPermissions?.has(
            PermissionFlagsBits.ManageChannels
        );

        if (interaction.user.id !== ownerId && !staff) {
            return reply(
                interaction,
                'فقط صاحب التكت أو الإدارة يقدر يغلقه.'
            );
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

        ticketClaims.set(
            interaction.channel.id,
            interaction.user.id
        );

        return reply(
            interaction,
            `تم استلام التكت بواسطة ${interaction.user}.`
        );
    }
}

// ==========================================
// MAGMA SYSTEM | GENERAL HELPERS
// ==========================================

async function reply(interaction, content, ephemeral = true) {
    const payload = { content, ephemeral };

    if (interaction.deferred || interaction.replied) {
        return interaction.followUp(payload);
    }

    return interaction.reply(payload);
}

// ==========================================
// MAGMA SYSTEM | ADS
// ==========================================

async function publishAd(interaction) {
    if (!isEconomyAdmin(interaction)) {
        return reply(interaction, 'نشر الإعلانات متاح للإدارة فقط.');
    }

    const content = interaction.options.getString('النص', true);

    if (!content.trim() || content.length > 4000) {
        return reply(interaction, 'محتوى الإعلان غير صالح أو طويل جداً.');
    }

    const channel = await client.channels.fetch(
        ADS_AND_SUCCESS_CHANNEL_ID
    ).catch(() => null);

    if (
        !channel ||
        !channel.isTextBased() ||
        channel.guildId !== interaction.guildId
    ) {
        return reply(interaction, 'روم الإعلانات غير موجود أو غير متاح.');
    }

    const embed = new EmbedBuilder()
        .setColor(0xE67E22)
        .setTitle('MAGMA | إعلان جديد')
        .setDescription(content)
        .setFooter({
            text: `MAGMA SYSTEM | ${interaction.user.tag}`
        })
        .setTimestamp();

    await channel.send({
        embeds: [embed],
        allowedMentions: { parse: [] }
    });

    return reply(
        interaction,
        `تم نشر إعلانك بنجاح في ${channel}.`
    );
}

// ==========================================
// MAGMA SYSTEM | GROQ AI
// ==========================================

client.on(Events.MessageCreate, async message => {
    try {
        if (!message.guild || message.author.bot) return;
        if (!process.env.GROQ_API_KEY) return;

        const mentioned = message.mentions.has(client.user);

        let repliedToBot = false;

        if (message.reference?.messageId) {
            const referenced = await message.channel.messages.fetch(
                message.reference.messageId
            ).catch(() => null);

            repliedToBot =
                referenced?.author?.id === client.user.id;
        }

        if (!mentioned && !repliedToBot) return;

        const userMessage = message.content
            .replace(new RegExp(`<@!?${client.user.id}>`, 'g'), '')
            .trim();

        if (!userMessage) {
            return message.reply('هلا بيك! شلون أگدر أساعدك؟');
        }

        const historyKey =
            `${message.guild.id}:${message.channel.id}:${message.author.id}`;

        if (!aiHistory.has(historyKey)) {
            aiHistory.set(historyKey, []);
        }

        const history = aiHistory.get(historyKey);

        const messages = [
            {
                role: 'system',
                content:
                    'أنت مساعد MAGMA SYSTEM في ديسكورد. ' +
                    'تحدث باللغة العربية باللهجة العراقية بشكل طبيعي ومحترم. ' +
                    'أجب بوضوح واختصار، ولا تدّعي تنفيذ عمليات لم تنفذها.'
            },
            ...history.slice(-8),
            {
                role: 'user',
                content: userMessage.slice(0, 3000)
            }
        ];

        await message.channel.sendTyping();

        const response = await fetch(
            'https://api.groq.com/openai/v1/chat/completions',
            {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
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
            const error = await response.text();
            console.error('Groq API error:', error);

            return message.reply(
                'صار خطأ بالذكاء الاصطناعي، حاول بعد شوية.'
            );
        }

        const result = await response.json();

        const answer =
            result.choices?.[0]?.message?.content?.trim();

        if (!answer) {
            return message.reply(
                'ما قدرت أجهز إجابة، حاول مرة ثانية.'
            );
        }

        history.push(
            {
                role: 'user',
                content: userMessage.slice(0, 3000)
            },
            {
                role: 'assistant',
                content: answer
            }
        );

        if (history.length > 12) {
            history.splice(0, history.length - 12);
        }

        return message.reply({
            content: answer.slice(0, 1900),
            allowedMentions: {
                repliedUser: false
            }
        });

    } catch (error) {
        console.error('MAGMA AI error:', error);

        await message.reply(
            'حدث خطأ أثناء تشغيل الذكاء الاصطناعي.'
        ).catch(() => {});
    }
});

// ==========================================
// MAGMA SYSTEM | READY
// ==========================================

client.once(Events.ClientReady, async () => {
    console.log('==============================');
    console.log('       MAGMA SYSTEM');
    console.log('       STATUS: ONLINE');
    console.log(`Bot: ${client.user.tag}`);
    console.log(`Servers: ${client.guilds.cache.size}`);
    console.log('==============================');

    dataReady = loadPersistentData();

    try {
        await dataReady;
    } catch (error) {
        console.error('MAGMA startup data error:', error);
        return;
    }

    // تحميل الإنفايتات
    for (const guild of client.guilds.cache.values()) {
        await refreshInviteCache(guild);
    }

    // استعادة المشاركين من رياكشن القيفواي بعد إعادة التشغيل
    for (const giveaway of giveaways) {
        if (!giveaway.ended) {
            try {
                await syncGiveawayParticipants(giveaway);
            } catch (error) {
                console.error('Giveaway restore error:', error);
            }
        }
    }

    await savePersistentData().catch(console.error);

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
// MAGMA SYSTEM | INTERACTIONS
// ==========================================

client.on(Events.InteractionCreate, async interaction => {
    try {
        await dataReady;

        // زر استلام الإنفايت
        if (
            interaction.isButton() &&
            interaction.customId.startsWith('magma_invite_claim:')
        ) {
            const ownerId = interaction.customId.split(':')[1];

            if (ownerId !== interaction.user.id) {
                return reply(
                    interaction,
                    'هذا الزر ليس خاصاً بك.'
                );
            }

            return await handleInviteClaim(interaction);
        }

        // أزرار التحويل
        if (
            interaction.isButton() &&
            (
                interaction.customId.startsWith('magma_conversion_accept:') ||
                interaction.customId.startsWith('magma_conversion_reject:')
            )
        ) {
            return await handleConversionButton(interaction);
        }

        // أزرار التكت
        if (
            interaction.isButton() &&
            interaction.customId.startsWith('magma_ticket_')
        ) {
            return await handleTicketButton(interaction);
        }

        if (!interaction.isChatInputCommand()) return;

        const name = interaction.commandName;
        const guild = interaction.guild;

        if (!guild) {
            return reply(
                interaction,
                'هذا الأمر يعمل داخل السيرفر فقط.'
            );
        }

        // ======================================
        // INVITE COMMAND
        // ======================================

        if (name === 'انفايت') {
            const data = getInviteData(
                guild.id,
                interaction.user.id
            );

            const available = getUnclaimedInvites(
                guild.id,
                interaction.user.id
            );

            const reward = available.length * INVITE_REWARD;

            const embed = new EmbedBuilder()
                .setColor(0xE67E22)
                .setTitle('MAGMA | Invite System')
                .setDescription(
                    `**العضو:** ${interaction.user}\n` +
                    `**الدعوات الصحيحة:** ${data.invitedUsers.length}\n` +
                    `**الدعوات المستلمة:** ${data.claimedUsers.length}\n` +
                    `**الدعوات المتاحة:** ${available.length}\n\n` +
                    `**المكافأة لكل دعوة:** ${formatMoney(INVITE_REWARD)} MAGMA\n` +
                    `**مكافآتك المتاحة:** ${formatMoney(reward)} MAGMA`
                )
                .setTimestamp();

            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId(
                        `magma_invite_claim:${interaction.user.id}`
                    )
                    .setLabel('استلام المكافأة')
                    .setStyle(ButtonStyle.Success)
                    .setDisabled(available.length <= 0)
            );

            return interaction.reply({
                embeds: [embed],
                components: [row],
                ephemeral: true
            });
        }

        // ======================================
        // ADS COMMAND
        // ======================================

        if (name === 'اعلان') {
            return await publishAd(interaction);
        }

        // ======================================
        // CURRENCY COMMANDS
        // ======================================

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
                return reply(
                    interaction,
                    'رصيدك لا يكفي لإتمام التحويل.'
                );
            }

            const oldTarget = getBalance(guild.id, target.id);

            setBalance(
                guild.id,
                interaction.user.id,
                senderBalance - amount
            );

            setBalance(
                guild.id,
                target.id,
                oldTarget + amount
            );

            try {
                await savePersistentData();
            } catch (error) {
                setBalance(
                    guild.id,
                    interaction.user.id,
                    senderBalance
                );

                setBalance(guild.id, target.id, oldTarget);

                console.error('Currency transfer error:', error);

                return reply(
                    interaction,
                    'تعذر حفظ التحويل. حاول مرة ثانية.'
                );
            }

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

            if (
                target.bot ||
                !Number.isSafeInteger(amount) ||
                amount <= 0
            ) {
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

                return reply(
                    interaction,
                    'تعذر حفظ تعديل الرصيد.'
                );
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

        // ======================================
        // PROBOT CONVERSION REQUEST
        // ======================================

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
                        'لديك طلب تحويل قيد المراجعة بالفعل.'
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
                        'روم طلبات التحويل غير موجود أو غير متاح.'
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
                        'تعذر حفظ الطلب. حاول مرة ثانية.'
                    );
                }

                return interaction.editReply(
                    `تم إرسال طلب التحويل للإدارة بنجاح.\n` +
                    `المبلغ: **${formatMoney(amount)} MAGMA**\n` +
                    `المقابل: **${formatMoney(amount / 2)} ProBot Credits**\n` +
                    'انتظر مراجعة الإدارة.'
                );

            } catch (error) {
                console.error('Conversion error:', error);

                return interaction.editReply(
                    'حدث خطأ أثناء إرسال طلب التحويل.'
                ).catch(() => {});
            } finally {
                creatingConversionRequests.delete(lockKey);
            }
        }

        // ======================================
        // GIVEAWAY COMMAND
        // ======================================

        if (name === 'قيفواي') {
            if (!isEconomyAdmin(interaction)) {
                return reply(
                    interaction,
                    'إنشاء القيفواي متاح للإدارة فقط.'
                );
            }

            const prizeAmount = interaction.options.getInteger(
                'المبلغ',
                true
            );

            // المدة نص مثل 10m أو 2h أو 1d
            const durationText = interaction.options.getString(
                'المدة',
                true
            );

            const durationMs = parseDuration(durationText);

            const winnerCount = interaction.options.getInteger(
                'الفائزين',
                true
            );

            if (
                !Number.isSafeInteger(prizeAmount) ||
                prizeAmount <= 0 ||
                !durationMs ||
                !Number.isSafeInteger(winnerCount) ||
                winnerCount <= 0
            ) {
                return reply(
                    interaction,
                    'تأكد من المبلغ والمدة وعدد الفائزين. أمثلة المدة: 10m أو 2h أو 1d.'
                );
            }

            await interaction.deferReply({ ephemeral: true });

            const giveaway = {
                guildId: guild.id,
                channelId: interaction.channelId,
                hostId: interaction.user.id,
                prizeAmount,
                winnerCount,
                endsAt: Date.now() + durationMs,
                participants: [],
                winners: [],
                payouts: {},
                rewardDistributed: false,
                ended: false,
                messageId: null
            };

            const message = await interaction.channel.send({
                embeds: [makeGiveawayEmbed(giveaway)],
                allowedMentions: { parse: [] }
            });

            giveaway.messageId = message.id;

            try {
                // إضافة رياكشن الدخول تلقائياً
                await message.react(GIVEAWAY_EMOJI);

                giveaways.push(giveaway);

                await savePersistentData();

            } catch (error) {
                giveaways = giveaways.filter(
                    item => item.messageId !== message.id
                );

                await message.delete().catch(() => {});

                console.error('Giveaway creation error:', error);

                return interaction.editReply(
                    'تعذر إنشاء القيفواي أو إضافة الرياكشن.'
                );
            }

            return interaction.editReply(
                `تم إنشاء القيفواي بنجاح!\n` +
                `الجائزة: **${formatMoney(prizeAmount)} MAGMA**\n` +
                `عدد الفائزين: **${winnerCount}**\n` +
                `المدة: **${durationText}**\n` +
                `معرف القيفواي: \`${message.id}\``
            );
        }

        // ======================================
        // END GIVEAWAY
        // ======================================

        if (name === 'انهاء_قيفواي') {
            if (!isEconomyAdmin(interaction)) {
                return reply(
                    interaction,
                    'إنهاء القيفواي متاح للإدارة فقط.'
                );
            }

            const id = interaction.options.getString('المعرف', true);

            const giveaway = giveaways.find(
                item =>
                    item.messageId === id &&
                    item.guildId === guild.id
            );

            if (!giveaway || giveaway.ended) {
                return reply(
                    interaction,
                    'لم أجد قيفواي فعالاً بهذا المعرف.'
                );
            }

            await finishGiveaway(giveaway);

            return reply(
                interaction,
                giveaway.ended
                    ? 'تم إنهاء القيفواي وتوزيع الجوائز.'
                    : 'تعذر إنهاء القيفواي. راجع سجلات البوت.'
            );
        }

        // ======================================
        // REROLL GIVEAWAY
        // ======================================

        if (name === 'اعادة_سحب') {
            if (!isEconomyAdmin(interaction)) {
                return reply(
                    interaction,
                    'إعادة السحب متاحة للإدارة فقط.'
                );
            }

            const id = interaction.options.getString('المعرف', true);

            const giveaway = giveaways.find(
                item =>
                    item.messageId === id &&
                    item.guildId === guild.id
            );

            if (
                !giveaway ||
                !giveaway.ended ||
                !giveaway.rewardDistributed
            ) {
                return reply(
                    interaction,
                    'القيفواي غير موجود أو لم يتم توزيع جائزته.'
                );
            }

            const previousWinners = [...giveaway.winners];

            const eligible = giveaway.participants.filter(
                userId => !previousWinners.includes(userId)
            );

            if (!eligible.length) {
                return reply(
                    interaction,
                    'لا يوجد مشاركون آخرون لإعادة السحب بينهم.'
                );
            }

            const oldWinner = previousWinners[
                previousWinners.length - 1
            ];

            if (!oldWinner) {
                return reply(
                    interaction,
                    'لا يوجد فائز سابق لاستبداله.'
                );
            }

            const oldAmount = Number(
                giveaway.payouts?.[oldWinner] || 0
            );

            if (oldAmount <= 0) {
                return reply(
                    interaction,
                    'تعذر تحديد حصة الفائز السابق.'
                );
            }

            const oldBalance = getBalance(guild.id, oldWinner);

            if (oldBalance < oldAmount) {
                return reply(
                    interaction,
                    'لا يمكن إعادة السحب؛ الفائز السابق لم يعد يملك كامل حصته.'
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

            giveaway.winners = previousWinners
                .slice(0, -1)
                .concat(winner);

            delete giveaway.payouts[oldWinner];
            giveaway.payouts[winner] = oldAmount;

            try {
                await savePersistentData();
            } catch (error) {
                setBalance(guild.id, oldWinner, oldBalance);
                setBalance(guild.id, winner, newBalance);

                giveaway.winners = oldWinners;
                giveaway.payouts = oldPayouts;

                console.error('Giveaway reroll error:', error);

                return reply(
                    interaction,
                    'تعذر حفظ إعادة السحب.'
                );
            }

            await updateGiveawayMessage(giveaway);

            const channel = await client.channels.fetch(
                giveaway.channelId
            ).catch(() => null);

            if (channel && channel.isTextBased()) {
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
                `الفائز الجديد: <@${winner}>\n` +
                `تم تحويل حصته: **${formatMoney(oldAmount)} MAGMA**`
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

// ==========================================
// MAGMA SYSTEM | START
// ==========================================

client.login(process.env.DISCORD_TOKEN);
