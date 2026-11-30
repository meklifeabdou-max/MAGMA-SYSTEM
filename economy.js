
const {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    PermissionFlagsBits
} = require('discord.js');

const REPO = process.env.GITHUB_REPOSITORY;
const TOKEN = process.env.GITHUB_TOKEN;
const BRANCH = process.env.GITHUB_REF_NAME || 'main';

let economy = { balances: {} };
let giveaways = [];
let saveQueue = Promise.resolve();
let readyPromise = Promise.resolve();
const finishing = new Set();

const money = n => Number(n || 0).toLocaleString('en-US');

function isAdmin(interaction) {
    return interaction.memberPermissions?.has(
        PermissionFlagsBits.ManageGuild
    ) || interaction.memberPermissions?.has(
        PermissionFlagsBits.Administrator
    );
}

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

function githubHeaders() {
    return {
        'Authorization': `Bearer ${TOKEN}`,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
    };
}

function fileUrl(path) {
    const safePath = path.split('/').map(encodeURIComponent).join('/');
    return `https://api.github.com/repos/${REPO}/contents/${safePath}?ref=${encodeURIComponent(BRANCH)}`;
}

async function readJson(path, fallback) {
    const response = await fetch(fileUrl(path), {
        headers: githubHeaders()
    });

    if (response.status === 404) return fallback;

    if (!response.ok) {
        throw new Error(`GitHub read error ${response.status}: ${path}`);
    }

    const file = await response.json();
    const content = Buffer.from(
        file.content.replace(/\n/g, ''),
        'base64'
    ).toString('utf8');

    return JSON.parse(content);
}

async function writeJson(path, data) {
    const url = fileUrl(path);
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
        message: `Save MAGMA data: ${path}`,
        content: Buffer.from(
            JSON.stringify(data, null, 2),
            'utf8'
        ).toString('base64'),
        branch: BRANCH
    };

    if (sha) body.sha = sha;

    const putResponse = await fetch(url.split('?')[0], {
        method: 'PUT',
        headers: {
            ...githubHeaders(),
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
    });

    if (!putResponse.ok) {
        const errorText = await putResponse.text();
        throw new Error(`GitHub save failed: ${putResponse.status} ${errorText}`);
    }
}

function saveAll() {
    if (!TOKEN || !REPO) {
        console.error('GITHUB_TOKEN أو GITHUB_REPOSITORY غير متوفر.');
        return Promise.resolve();
    }

    saveQueue = saveQueue.then(async () => {
        await writeJson('data.json', economy);
        await writeJson('giveaways.json', giveaways);
        console.log('تم حفظ بيانات MAGMA على GitHub.');
    }).catch(error => {
        console.error('خطأ بحفظ البيانات:', error);
    });

    return saveQueue;
}

async function loadData() {
    if (!TOKEN || !REPO) {
        console.error('لم يتم ضبط GitHub Token أو Repository.');
        return;
    }

    try {
        economy = await readJson('data.json', { balances: {} });
        giveaways = await readJson('giveaways.json', []);

        if (!economy || typeof economy !== 'object') {
            economy = { balances: {} };
        }

        if (!economy.balances) economy.balances = {};
        if (!Array.isArray(giveaways)) giveaways = [];

        console.log('تم تحميل أرصدة MAGMA والقيفوايات من GitHub.');
    } catch (error) {
        console.error('تعذر تحميل بيانات MAGMA:', error);
    }
}

function makeGiveawayEmbed(giveaway, ended = false) {
    const description = ended
        ? `**الجائزة:** ${giveaway.prize}\n**عدد المشاركين:** ${giveaway.participants.length}\n**الفائزون:** ${
            giveaway.winners?.length
                ? giveaway.winners.map(id => `<@${id}>`).join('، ')
                : 'لا يوجد فائزون'
        }`
        : `**الجائزة:** ${giveaway.prize}\n**الفائزون المطلوبون:** ${giveaway.winnerCount}\n**ينتهي:** <t:${Math.floor(giveaway.endsAt / 1000)}:R>\n**المشاركون:** ${giveaway.participants.length}`;

    return new EmbedBuilder()
        .setColor(ended ? 0x777777 : 0x2ECC71)
        .setTitle(ended ? 'انتهى القيفواي' : 'قيفواي MAGMA')
        .setDescription(description)
        .setFooter({ text: `Giveaway ID: ${giveaway.messageId}` })
        .setTimestamp();
}

function giveawayButton(giveaway, ended = false) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`magma_giveaway_join:${giveaway.messageId}`)
            .setLabel(ended ? 'انتهى القيفواي' : 'دخول القيفواي')
            .setStyle(ended ? ButtonStyle.Secondary : ButtonStyle.Success)
            .setDisabled(ended)
    );
}

async function finishGiveaway(giveaway) {
    if (!giveaway || giveaway.ended || finishing.has(giveaway.messageId)) {
        return;
    }

    finishing.add(giveaway.messageId);

    try {
        const shuffled = [...giveaway.participants];

        for (let i = shuffled.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }

        giveaway.winners = shuffled.slice(
            0,
            Math.min(giveaway.winnerCount, shuffled.length)
        );
        giveaway.ended = true;

        const channel = await client.channels.fetch(giveaway.channelId)
            .catch(() => null);

        if (channel && channel.isTextBased()) {
            const message = await channel.messages.fetch(giveaway.messageId)
                .catch(() => null);

            if (message) {
                await message.edit({
                    embeds: [makeGiveawayEmbed(giveaway, true)],
                    components: [giveawayButton(giveaway, true)]
                }).catch(console.error);

                if (giveaway.winners.length) {
                    await channel.send(
                        `مبروك للفائزين: ${giveaway.winners.map(id => `<@${id}>`).join('، ')}\nالجائزة: **${giveaway.prize}**`
                    ).catch(console.error);
                } else {
                    await channel.send(
                        `انتهى القيفواي **${giveaway.prize}** ولم يشارك أحد.`
                    ).catch(console.error);
                }
            }
        }

        await saveAll();
    } finally {
        finishing.delete(giveaway.messageId);
    }
}

async function handleButton(interaction) {
    const messageId = interaction.customId.split(':')[1];
    const giveaway = giveaways.find(g => g.messageId === messageId);

    if (!giveaway || giveaway.ended) {
        return interaction.reply({
            content: 'هذا القيفواي انتهى أو لم يعد موجوداً.',
            ephemeral: true
        });
    }

    if (giveaway.guildId !== interaction.guildId) {
        return interaction.reply({
            content: 'هذا القيفواي ليس من هذا السيرفر.',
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
    await saveAll();

    await interaction.reply({
        content: 'تم تسجيل مشاركتك بالقيفواي بنجاح.',
        ephemeral: true
    });

    const channel = interaction.channel;
    const message = await channel.messages.fetch(messageId).catch(() => null);

    if (message) {
        await message.edit({
            embeds: [makeGiveawayEmbed(giveaway)],
            components: [giveawayButton(giveaway)]
        }).catch(() => {});
    }
}

async function handleCommand(interaction) {
    const command = interaction.commandName;

    if (command === 'رصيدي') {
        const balance = getBalance(interaction.guildId, interaction.user.id);

        return interaction.reply({
            content: `رصيدك الحالي: **${money(balance)} MAGMA**`,
            ephemeral: true
        });
    }

    if (command === 'تحويل') {
        const target = interaction.options.getUser('عضو', true);
        const amount = interaction.options.getInteger('المبلغ', true);

        if (target.bot || target.id === interaction.user.id) {
            return interaction.reply({
                content: 'لا يمكنك تحويل MAGMA لهذا العضو.',
                ephemeral: true
            });
        }

        const senderBalance = getBalance(interaction.guildId, interaction.user.id);

        if (senderBalance < amount) {
            return interaction.reply({
                content: 'رصيدك لا يكفي لإتمام التحويل.',
                ephemeral: true
            });
        }

        setBalance(interaction.guildId, interaction.user.id, senderBalance - amount);
        setBalance(
            interaction.guildId,
            target.id,
            getBalance(interaction.guildId, target.id) + amount
        );

        await saveAll();

        return interaction.reply(
            `تم تحويل **${money(amount)} MAGMA** إلى ${target}.`
        );
    }

    if (command === 'توب_ماغما') {
        const prefix = `${interaction.guildId}:`;

        const top = Object.entries(economy.balances)
            .filter(([key, value]) => key.startsWith(prefix) && Number(value) > 0)
            .sort((a, b) => Number(b[1]) - Number(a[1]))
            .slice(0, 10);

        const description = top.length
            ? top.map(([key, value], index) =>
                `**${index + 1}.** <@${key.slice(prefix.length)}> — **${money(value)} MAGMA**`
            ).join('\n')
            : 'لا توجد أرصدة حتى الآن.';

        return interaction.reply({
            embeds: [
                new EmbedBuilder()
                    .setColor(0xE67E22)
                    .setTitle('أفضل 10 أرصدة MAGMA')
                    .setDescription(description)
            ]
        });
    }

    if (command === 'اضافة_ماغما' || command === 'سحب_ماغما') {
        if (!isAdmin(interaction)) {
            return interaction.reply({
                content: 'هذا الأمر للإدارة فقط.',
                ephemeral: true
            });
        }

        const target = interaction.options.getUser('عضو', true);
        const amount = interaction.options.getInteger('المبلغ', true);

        if (target.bot) {
            return interaction.reply({
                content: 'لا يمكن تعديل رصيد البوتات.',
                ephemeral: true
            });
        }

        const current = getBalance(interaction.guildId, target.id);

        if (command === 'سحب_ماغما' && current < amount) {
            return interaction.reply({
                content: 'رصيد العضو أقل من المبلغ المطلوب سحبه.',
                ephemeral: true
            });
        }

        const next = command === 'اضافة_ماغما'
            ? current + amount
            : current - amount;

        setBalance(interaction.guildId, target.id, next);
        await saveAll();

        return interaction.reply(
            `تم ${command === 'اضافة_ماغما' ? 'إضافة' : 'سحب'} **${money(amount)} MAGMA** ${
                command === 'اضافة_ماغما' ? 'إلى' : 'من'
            } ${target}.\nرصيده الآن: **${money(next)} MAGMA**`
        );
    }

    if (command === 'حساب_بروبوت') {
        const amount = interaction.options.getInteger('المبلغ', true);
        const result = amount / 2;

        return interaction.reply({
            content: `**${money(amount)} MAGMA** تساوي **${money(result)} ProBot Credits**.`,
            ephemeral: true
        });
    }

    if (command === 'قيفواي') {
        if (!isAdmin(interaction)) {
            return interaction.reply({
                content: 'إنشاء القيفواي متاح للإدارة فقط.',
                ephemeral: true
            });
        }

        const prize = interaction.options.getString('الجائزة', true);
        const minutes = interaction.options.getInteger('المدة', true);
        const winnerCount = interaction.options.getInteger('الفائزين', true);

        await interaction.deferReply();

        const endsAt = Date.now() + minutes * 60 * 1000;

        const giveaway = {
            guildId: interaction.guildId,
            channelId: interaction.channelId,
            hostId: interaction.user.id,
            prize,
            winnerCount,
            endsAt,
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
            components: [giveawayButton(giveaway)]
        });

        await saveAll();

        return interaction.editReply(
            `تم إنشاء القيفواي بنجاح.\nمعرف القيفواي: \`${message.id}\``
        );
    }

    if (command === 'انهاء_قيفواي') {
        if (!isAdmin(interaction)) {
            return interaction.reply({
                content: 'إنهاء القيفواي متاح للإدارة فقط.',
                ephemeral: true
            });
        }

        const id = interaction.options.getString('المعرف', true);
        const giveaway = giveaways.find(g => g.messageId === id);

        if (!giveaway || giveaway.ended) {
            return interaction.reply({
                content: 'لم أجد قيفواي فعالاً بهذا المعرف.',
                ephemeral: true
            });
        }

        await finishGiveaway(giveaway);

        return interaction.reply('تم إنهاء القيفواي.');
    }

    if (command === 'اعادة_سحب') {
        if (!isAdmin(interaction)) {
            return interaction.reply({
                content: 'إعادة السحب متاحة للإدارة فقط.',
                ephemeral: true
            });
        }

        const id = interaction.options.getString('المعرف', true);
        const giveaway = giveaways.find(g => g.messageId === id);

        if (!giveaway || !giveaway.ended) {
            return interaction.reply({
                content: 'القيفواي غير موجود أو لم ينتهِ بعد.',
                ephemeral: true
            });
        }

        const previousWinners = giveaway.winners || [];
        const eligible = giveaway.participants.filter(
            userId => !previousWinners.includes(userId)
        );

        if (!eligible.length) {
            return interaction.reply({
                content: 'لا يوجد مشاركون آخرون لإعادة السحب بينهم.',
                ephemeral: true
            });
        }

        const winner = eligible[Math.floor(Math.random() * eligible.length)];
        giveaway.winners = [...previousWinners, winner];

        await saveAll();

        const channel = await client.channels.fetch(giveaway.channelId).catch(() => null);

        if (channel && channel.isTextBased()) {
            await channel.send(
                `تمت إعادة السحب! الفائز الجديد: <@${winner}>\nالجائزة: **${giveaway.prize}**`
            ).catch(() => {});
        }

        return interaction.reply({
            content: `الفائز الجديد: <@${winner}>`,
            ephemeral: true
        });
    }
}

module.exports = function setupEconomy(clientInstance) {
    global.client = clientInstance;

    clientInstance.once('ready', async () => {
        readyPromise = loadData();
        await readyPromise;

        setInterval(async () => {
            const now = Date.now();

            for (const giveaway of giveaways) {
                if (!giveaway.ended && giveaway.endsAt <= now) {
                    await finishGiveaway(giveaway);
                }
            }
        }, 15000);
    });

    clientInstance.on('interactionCreate', async interaction => {
        try {
            await readyPromise;

            if (
                interaction.isButton() &&
                interaction.customId.startsWith('magma_giveaway_join:')
            ) {
                return await handleButton(interaction);
            }

            if (!interaction.isChatInputCommand()) return;

            const supported = [
                'رصيدي',
                'تحويل',
                'توب_ماغما',
                'اضافة_ماغما',
                'سحب_ماغما',
                'حساب_بروبوت',
                'قيفواي',
                'انهاء_قيفواي',
                'اعادة_سحب'
            ];

            if (!supported.includes(interaction.commandName)) return;

            await handleCommand(interaction);
        } catch (error) {
            console.error('MAGMA economy error:', error);

            if (interaction.deferred || interaction.replied) {
                await interaction.followUp({
                    content: 'حدث خطأ أثناء تنفيذ الأمر.',
                    ephemeral: true
                }).catch(() => {});
            } else {
                await interaction.reply({
                    content: 'حدث خطأ أثناء تنفيذ الأمر.',
                    ephemeral: true
                }).catch(() => {});
            }
        }
    });
};
