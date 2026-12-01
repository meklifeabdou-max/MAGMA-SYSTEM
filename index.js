```js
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
    }).catch(console.error);
}

async function finishGiveaway(giveaway) {
    if (
        giveaway.ended ||
        finishingGiveaways.has(giveaway.messageId)
    ) return;

    finishingGiveaways.add(giveaway.messageId);

    try {
        giveaway.ended = true;

        const participants = [...new Set(giveaway.participants)];

        const winnerCount = Math.min(
            giveaway.winnerCount,
            participants.length
        );

        const winners = [];

        for (let i = 0; i < winnerCount; i++) {
            const randomIndex = Math.floor(
                Math.random() * participants.length
            );

            winners.push(participants.splice(randomIndex, 1)[0]);
        }

        giveaway.winners = winners;
        giveaway.rewardDistributed = false;

        await savePersistentData();

        await updateGiveawayMessage(giveaway);

        if (!winners.length) {
            const channel = await client.channels.fetch(
                giveaway.channelId
            ).catch(() => null);

            if (channel?.isTextBased()) {
                await channel.send(
                    'انتهى القيفواي دون وجود مشاركين.'
                ).catch(() => {});
            }

            return;
        }

        const channel = await client.channels.fetch(
            giveaway.channelId
        ).catch(() => null);

        if (channel?.isTextBased()) {
            await channel.send({
                content:
                    \`انتهى القيفواي!\n\` +
                    `الفائزون: ${winners.map(id => `<@${id}>`).join('، ')}\n` +
                    `الجائزة الإجمالية: **${formatMoney(giveaway.prizeAmount)} MAGMA**`
            }).catch(() => {});
        }

        const perWinner = Math.floor(
            giveaway.prizeAmount / winners.length
        );

        for (const winnerId of winners) {
            const oldBalance = getBalance(
                giveaway.guildId,
                winnerId
            );

            setBalance(
                giveaway.guildId,
                winnerId,
                oldBalance + perWinner
            );
        }

        giveaway.rewardDistributed = true;

        await savePersistentData();

    } catch (error) {
        console.error('Finish giveaway error:', error);
    } finally {
        finishingGiveaways.delete(giveaway.messageId);
    }
}

async function checkGiveaways() {
    const now = Date.now();

    for (const giveaway of giveaways) {
        if (
            !giveaway.ended &&
            giveaway.endsAt <= now
        ) {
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
            await savePersistentData();
            await updateGiveawayMessage(giveaway);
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
// MAGMA SYSTEM | AI ASSISTANT
// ==========================================

function cleanAIHistory(userId) {
    const history = aiHistory.get(userId) || [];

    if (history.length > 12) {
        aiHistory.set(userId, history.slice(-12));
    }
}

async function askAI(userId, prompt) {
    const apiKey = process.env.GROQ_API_KEY;

    if (!apiKey) {
        throw new Error('GROQ_API_KEY is missing.');
    }

    const history = aiHistory.get(userId) || [];

    const messages = [
        {
            role: 'system',
            content:
                'أنت مساعد ذكي داخل سيرفر ديسكورد اسمه MAGMA. ' +
                'أجب باللغة العربية بشكل واضح ومختصر ومفيد. ' +
                'لا تدّعِ أنك تملك صلاحيات أو معلومات غير متاحة لك.'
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
                max_tokens: 700
            })
        }
    );

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(
            `Groq API error ${response.status}: ${errorText}`
        );
    }

    const data = await response.json();

    const answer =
        data.choices?.[0]?.message?.content?.trim();

    if (!answer) {
        throw new Error('AI returned an empty response.');
    }

    history.push(
        { role: 'user', content: prompt },
        { role: 'assistant', content: answer }
    );

    aiHistory.set(userId, history);
    cleanAIHistory(userId);

    return answer;
}

// ==========================================
// MAGMA SYSTEM | COMMANDS
// ==========================================

const commands = [
    {
        name: 'رصيدي',
        description: 'عرض رصيدك من عملة MAGMA'
    },
    {
        name: 'تحويل',
        description: 'طلب تحويل MAGMA إلى ProBot Credits'
    },
    {
        name: 'انفايت',
        description: 'عرض عدد دعواتك ومكافآتك'
    },
    {
        name: 'استلام',
        description: 'استلام مكافآت الإنفايت'
    },
    {
        name: 'اعلان',
        description: 'إرسال إعلان في روم الإعلانات'
    },
    {
        name: 'ذكاء',
        description: 'التحدث مع المساعد الذكي'
    },
    {
        name: 'قيفواي',
        description: 'إنشاء قيفواي بعملة MAGMA'
    },
    {
        name: 'اضافة',
        description: 'إضافة رصيد MAGMA لعضو'
    },
    {
        name: 'سحب',
        description: 'سحب رصيد MAGMA من عضو'
    },
    {
        name: 'تصفير',
        description: 'تصفير رصيد عضو'
    },
    {
        name: 'انهاء',
        description: 'إنهاء قيفواي'
    }
];

const slashCommands = [
    {
        name: 'رصيدي',
        description: 'عرض رصيدك من عملة MAGMA'
    },
    {
        name: 'تحويل',
        description: 'طلب تحويل MAGMA إلى ProBot Credits',
        options: [
            {
                type: 4,
                name: 'المبلغ',
                description: 'كمية MAGMA المراد تحويلها',
                required: true,
                min_value: 1
            }
        ]
    },
    {
        name: 'انفايت',
        description: 'عرض عدد دعواتك ومكافآتك'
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
                name: 'النص',
                description: 'نص الإعلان',
                required: true
            }
        ]
    },
    {
        name: 'ذكاء',
        description: 'التحدث مع المساعد الذكي',
        options: [
            {
                type: 3,
                name: 'سؤال',
                description: 'اكتب سؤالك للمساعد',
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
                name: 'الجائزة',
                description: 'إجمالي الجائزة بعملة MAGMA',
                required: true,
                min_value: 1
            },
            {
                type: 4,
                name: 'الفائزين',
                description: 'عدد الفائزين',
                required: true,
                min_value: 1,
                max_value: 20
            },
            {
                type: 3,
                name: 'المدة',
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
                name: 'العضو',
                description: 'العضو',
                required: true
            },
            {
                type: 4,
                name: 'المبلغ',
                description: 'كمية MAGMA',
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
                name: 'العضو',
                description: 'العضو',
                required: true
            },
            {
                type: 4,
                name: 'المبلغ',
                description: 'كمية MAGMA',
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
                name: 'العضو',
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
                name: 'المعرف',
                description: 'معرف رسالة القيفواي',
                required: true
            }
        ]
    }
];

async function registerCommands() {
    const token = process.env.DISCORD_TOKEN;
    const clientId = process.env.CLIENT_ID;
    const guildId = process.env.GUILD_ID;

    if (!token || !clientId || !guildId) {
        throw new Error(
            'DISCORD_TOKEN, CLIENT_ID and GUILD_ID are required.'
        );
    }

    const response = await fetch(
        `https://discord.com/api/v10/applications/${clientId}/guilds/${guildId}/commands`,
        {
            method: 'PUT',
            headers: {
                Authorization: `Bot ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(slashCommands)
        }
    );

    if (!response.ok) {
        const error = await response.text();
        throw new Error(
            `Command registration failed: ${response.status} ${error}`
        );
    }

    console.log('MAGMA slash commands registered.');
}const message = await channel.messages.fetch(
    giveaway.messageId
).catch(() => null);

if (!message) return;

await message.edit({
    embeds: [makeGiveawayEmbed(giveaway, giveaway.ended)],
    components: []
}).catch(console.error);
}

async function finishGiveaway(giveaway) {
    if (
        giveaway.ended ||
        finishingGiveaways.has(giveaway.messageId)
    ) return;

    finishingGiveaways.add(giveaway.messageId);

    try {
        giveaway.ended = true;

        const participants = [...new Set(giveaway.participants)];

        const winnerCount = Math.min(
            giveaway.winnerCount,
            participants.length
        );

        const winners = [];

        for (let i = 0; i < winnerCount; i++) {
            const randomIndex = Math.floor(
                Math.random() * participants.length
            );

            winners.push(participants.splice(randomIndex, 1)[0]);
        }

        giveaway.winners = winners;
        giveaway.rewardDistributed = false;

        await savePersistentData();

        await updateGiveawayMessage(giveaway);

        if (!winners.length) {
            const channel = await client.channels.fetch(
                giveaway.channelId
            ).catch(() => null);

            if (channel?.isTextBased()) {
                await channel.send(
                    'انتهى القيفواي دون وجود مشاركين.'
                ).catch(() => {});
            }

            return;
        }

        const channel = await client.channels.fetch(
            giveaway.channelId
        ).catch(() => null);

        if (channel?.isTextBased()) {
            await channel.send({
                content:
                    `انتهى القيفواي!\n` +
                    `الفائزون: ${winners.map(id => `<@${id}>`).join('، ')}\n` +
                    `الجائزة الإجمالية: **${formatMoney(giveaway.prizeAmount)} MAGMA**`
            }).catch(() => {});
        }

        const perWinner = Math.floor(
            giveaway.prizeAmount / winners.length
        );

        for (const winnerId of winners) {
            const oldBalance = getBalance(
                giveaway.guildId,
                winnerId
            );

            setBalance(
                giveaway.guildId,
                winnerId,
                oldBalance + perWinner
            );
        }

        giveaway.rewardDistributed = true;

        await savePersistentData();

    } catch (error) {
        console.error('Finish giveaway error:', error);
    } finally {
        finishingGiveaways.delete(giveaway.messageId);
    }
}

async function checkGiveaways() {
    const now = Date.now();

    for (const giveaway of giveaways) {
        if (
            !giveaway.ended &&
            giveaway.endsAt <= now
        ) {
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
            await savePersistentData();
            await updateGiveawayMessage(giveaway);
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
// MAGMA SYSTEM | AI ASSISTANT
// ==========================================

function cleanAIHistory(userId) {
    const history = aiHistory.get(userId) || [];

    if (history.length > 12) {
        aiHistory.set(userId, history.slice(-12));
    }
}

async function askAI(userId, prompt) {
    const apiKey = process.env.GROQ_API_KEY;

    if (!apiKey) {
        throw new Error('GROQ_API_KEY is missing.');
    }

    const history = aiHistory.get(userId) || [];

    const messages = [
        {
            role: 'system',
            content:
                'أنت مساعد ذكي داخل سيرفر ديسكورد اسمه MAGMA. ' +
                'أجب باللغة العربية بشكل واضح ومختصر ومفيد. ' +
                'لا تدّعِ أنك تملك صلاحيات أو معلومات غير متاحة لك.'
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
                max_tokens: 700
            })
        }
    );

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(
            `Groq API error ${response.status}: ${errorText}`
        );
    }

    const data = await response.json();

    const answer =
        data.choices?.[0]?.message?.content?.trim();

    if (!answer) {
        throw new Error('AI returned an empty response.');
    }

    history.push(
        { role: 'user', content: prompt },
        { role: 'assistant', content: answer }
    );

    aiHistory.set(userId, history);
    cleanAIHistory(userId);

    return answer;
}

// ==========================================
// MAGMA SYSTEM | COMMANDS
// ==========================================

const commands = [
    {
        name: 'رصيدي',
        description: 'عرض رصيدك من عملة MAGMA'
    },
    {
        name: 'تحويل',
        description: 'طلب تحويل MAGMA إلى ProBot Credits'
    },
    {
        name: 'انفايت',
        description: 'عرض عدد دعواتك ومكافآتك'
    },
    {
        name: 'استلام',
        description: 'استلام مكافآت الإنفايت'
    },
    {
        name: 'اعلان',
        description: 'إرسال إعلان في روم الإعلانات'
    },
    {
        name: 'ذكاء',
        description: 'التحدث مع المساعد الذكي'
    },
    {
        name: 'قيفواي',
        description: 'إنشاء قيفواي بعملة MAGMA'
    },
    {
        name: 'اضافة',
        description: 'إضافة رصيد MAGMA لعضو'
    },
    {
        name: 'سحب',
        description: 'سحب رصيد MAGMA من عضو'
    },
    {
        name: 'تصفير',
        description: 'تصفير رصيد عضو'
    },
    {
        name: 'انهاء',
        description: 'إنهاء قيفواي'
    }
];

const slashCommands = [
    {
        name: 'رصيدي',
        description: 'عرض رصيدك من عملة MAGMA'
    },
    {
        name: 'تحويل',
        description: 'طلب تحويل MAGMA إلى ProBot Credits',
        options: [
            {
                type: 4,
                name: 'المبلغ',
                description: 'كمية MAGMA المراد تحويلها',
                required: true,
                min_value: 1
            }
        ]
    },
    {
        name: 'انفايت',
        description: 'عرض عدد دعواتك ومكافآتك'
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
                name: 'النص',
                description: 'نص الإعلان',
                required: true
            }
        ]
    },
    {
        name: 'ذكاء',
        description: 'التحدث مع المساعد الذكي',
        options: [
            {
                type: 3,
                name: 'سؤال',
                description: 'اكتب سؤالك للمساعد',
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
                name: 'الجائزة',
                description: 'إجمالي الجائزة بعملة MAGMA',
                required: true,
                min_value: 1
            },
            {
                type: 4,
                name: 'الفائزين',
                description: 'عدد الفائزين',
                required: true,
                min_value: 1,
                max_value: 20
            },
            {
                type: 3,
                name: 'المدة',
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
                name: 'العضو',
                description: 'العضو',
                required: true
            },
            {
                type: 4,
                name: 'المبلغ',
                description: 'كمية MAGMA',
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
                name: 'العضو',
                description: 'العضو',
                required: true
            },
            {
                type: 4,
                name: 'المبلغ',
                description: 'كمية MAGMA',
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
                name: 'العضو',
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
                name: 'المعرف',
                description: 'معرف رسالة القيفواي',
                required: true
            }
        ]
    }
];

async function registerCommands() {
    const token = process.env.DISCORD_TOKEN;
    const clientId = process.env.CLIENT_ID;
    const guildId = process.env.GUILD_ID;

    if (!token || !clientId || !guildId) {
        throw new Error(
            'DISCORD_TOKEN, CLIENT_ID and GUILD_ID are required.'
        );
    }

    const response = await fetch(
        `https://discord.com/api/v10/applications/${clientId}/guilds/${guildId}/commands`,
        {
            method: 'PUT',
            headers: {
                Authorization: `Bot ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(slashCommands)
        }
    );

    if (!response.ok) {
        const error = await response.text();
        throw new Error(
            `Command registration failed: ${response.status} ${error}`
        );
    }

    console.log('MAGMA slash commands registered.');
}const message = await channel.messages.fetch(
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

    if (!reaction) return;

    const users = await reaction.users.fetch();

    giveaway.participants = users
        .filter(user => !user.bot)
        .map(user => user.id);
}

async function finishGiveaway(giveaway) {
    if (
        giveaway.ended ||
        finishingGiveaways.has(giveaway.messageId)
    ) return;

    finishingGiveaways.add(giveaway.messageId);

    try {
        giveaway.ended = true;

        const participants = [...new Set(giveaway.participants)];

        const winnerCount = Math.min(
            giveaway.winnerCount,
            participants.length
        );

        const winners = [];

        for (let i = 0; i < winnerCount; i++) {
            const randomIndex = Math.floor(
                Math.random() * participants.length
            );

            winners.push(participants.splice(randomIndex, 1)[0]);
        }

        giveaway.winners = winners;
        giveaway.rewardDistributed = false;

        await savePersistentData();

        await updateGiveawayMessage(giveaway);

        if (!winners.length) {
            const channel = await client.channels.fetch(
                giveaway.channelId
            ).catch(() => null);

            if (channel?.isTextBased()) {
                await channel.send(
                    'انتهى القيفواي دون وجود مشاركين.'
                ).catch(() => {});
            }

            return;
        }

        const channel = await client.channels.fetch(
            giveaway.channelId
        ).catch(() => null);

        if (channel?.isTextBased()) {
            await channel.send({
                content:
                    `انتهى القيفواي!\n` +
                    `الفائزون: ${winners.map(id => `<@${id}>`).join('، ')}\n` +
                    `الجائزة الإجمالية: **${formatMoney(giveaway.prizeAmount)} MAGMA**`
            }).catch(() => {});
        }

        const perWinner = Math.floor(
            giveaway.prizeAmount / winners.length
        );

        for (const winnerId of winners) {
            const oldBalance = getBalance(
                giveaway.guildId,
                winnerId
            );

            setBalance(
                giveaway.guildId,
                winnerId,
                oldBalance + perWinner
            );
        }

        giveaway.rewardDistributed = true;

        await savePersistentData();

    } catch (error) {
        console.error('Finish giveaway error:', error);
    } finally {
        finishingGiveaways.delete(giveaway.messageId);
    }
}

async function checkGiveaways() {
    const now = Date.now();

    for (const giveaway of giveaways) {
        if (
            !giveaway.ended &&
            giveaway.endsAt <= now
        ) {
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
            await savePersistentData();
            await updateGiveawayMessage(giveaway);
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
// MAGMA SYSTEM | AI ASSISTANT
// ==========================================

function cleanAIHistory(userId) {
    const history = aiHistory.get(userId) || [];

    if (history.length > 12) {
        aiHistory.set(userId, history.slice(-12));
    }
}

async function askAI(userId, prompt) {
    const apiKey = process.env.GROQ_API_KEY;

    if (!apiKey) {
        throw new Error('GROQ_API_KEY is missing.');
    }

    const history = aiHistory.get(userId) || [];

    const messages = [
        {
            role: 'system',
            content:
                'أنت مساعد ذكي داخل سيرفر ديسكورد اسمه MAGMA. ' +
                'أجب باللغة العربية بشكل واضح ومختصر ومفيد. ' +
                'لا تدّعِ أنك تملك صلاحيات أو معلومات غير متاحة لك.'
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
                max_tokens: 700
            })
        }
    );

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(
            `Groq API error ${response.status}: ${errorText}`
        );
    }

    const data = await response.json();

    const answer =
        data.choices?.[0]?.message?.content?.trim();

    if (!answer) {
        throw new Error('AI returned an empty response.');
    }

    history.push(
        { role: 'user', content: prompt },
        { role: 'assistant', content: answer }
    );

    aiHistory.set(userId, history);
    cleanAIHistory(userId);

    return answer;
}

// ==========================================
// MAGMA SYSTEM | COMMANDS
// ==========================================

const commands = [
    {
        name: 'رصيدي',
        description: 'عرض رصيدك من عملة MAGMA'
    },
    {
        name: 'تحويل',
        description: 'طلب تحويل MAGMA إلى ProBot Credits'
    },
    {
        name: 'انفايت',
        description: 'عرض عدد دعواتك ومكافآتك'
    },
    {
        name: 'استلام',
        description: 'استلام مكافآت الإنفايت'
    },
    {
        name: 'اعلان',
        description: 'إرسال إعلان في روم الإعلانات'
    },
    {
        name: 'ذكاء',
        description: 'التحدث مع المساعد الذكي'
    },
    {
        name: 'قيفواي',
        description: 'إنشاء قيفواي بعملة MAGMA'
    },
    {
        name: 'اضافة',
        description: 'إضافة رصيد MAGMA لعضو'
    },
    {
        name: 'سحب',
        description: 'سحب رصيد MAGMA من عضو'
    },
    {
        name: 'تصفير',
        description: 'تصفير رصيد عضو'
    },
    {
        name: 'انهاء',
        description: 'إنهاء قيفواي'
    }
];

const slashCommands = [
    {
        name: 'رصيدي',
        description: 'عرض رصيدك من عملة MAGMA'
    },
    {
        name: 'تحويل',
        description: 'طلب تحويل MAGMA إلى ProBot Credits',
        options: [
            {
                type: 4,
                name: 'المبلغ',
                description: 'كمية MAGMA المراد تحويلها',
                required: true,
                min_value: 1
            }
        ]
    },
    {
        name: 'انفايت',
        description: 'عرض عدد دعواتك ومكافآتك'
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
                name: 'النص',
                description: 'نص الإعلان',
                required: true
            }
        ]
    },
    {
        name: 'ذكاء',
        description: 'التحدث مع المساعد الذكي',
        options: [
            {
                type: 3,
                name: 'سؤال',
                description: 'اكتب سؤالك للمساعد',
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
                name: 'الجائزة',
                description: 'إجمالي الجائزة بعملة MAGMA',
                required: true,
                min_value: 1
            },
            {
                type: 4,
                name: 'الفائزين',
                description: 'عدد الفائزين',
                required: true,
                min_value: 1,
                max_value: 20
            },
            {
                type: 3,
                name: 'المدة',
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
                name: 'العضو',
                description: 'العضو',
                required: true
            },
            {
                type: 4,
                name: 'المبلغ',
                description: 'كمية MAGMA',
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
                name: 'العضو',
                description: 'العضو',
                required: true
            },
            {
                type: 4,
                name: 'المبلغ',
                description: 'كمية MAGMA',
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
                name: 'العضو',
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
                name: 'المعرف',
                description: 'معرف رسالة القيفواي',
                required: true
            }
        ]
    }
];

async function registerCommands() {
    const token = process.env.DISCORD_TOKEN;
    const clientId = process.env.CLIENT_ID;
    const guildId = process.env.GUILD_ID;

    if (!token || !clientId || !guildId) {
        throw new Error(
            'DISCORD_TOKEN, CLIENT_ID and GUILD_ID are required.'
        );
    }

    const response = await fetch(
        `https://discord.com/api/v10/applications/${clientId}/guilds/${guildId}/commands`,
        {
            method: 'PUT',
            headers: {
                Authorization: `Bot ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(slashCommands)
        }
    );

    if (!response.ok) {
        const error = await response.text();
        throw new Error(
            `Command registration failed: ${response.status} ${error}`
        );
    }

    console.log('MAGMA slash commands registered.');
}
