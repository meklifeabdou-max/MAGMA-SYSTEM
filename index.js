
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

// إعدادات مؤقتة: تعود للوضع الافتراضي بعد إعادة تشغيل البوت
const security = new Map();
const whitelist = new Map();
const securityLogs = new Map();
const ticketSettings = new Map();
const ticketOwners = new Map();
const ticketClaims = new Map();
const systemChannels = new Map();
const spamTracker = new Map();

// منع معالجة الرسالة نفسها أكثر من مرة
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
    if (!whitelist.has(guildId)) whitelist.set(guildId, new Set());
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

client.once(Events.ClientReady, () => {
    console.log('==============================');
    console.log('       MAGMA SYSTEM');
    console.log('       STATUS: ONLINE');
    console.log(`Bot: ${client.user.tag}`);
    console.log(`Servers: ${client.guilds.cache.size}`);
    console.log('==============================');
});

// تنفيذ أوامر السلاش والأزرار
client.on(Events.InteractionCreate, async interaction => {
    try {
        // أزرار التكت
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
                    name: `ticket-${interaction.user.username}`.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 90),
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
                if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels)) {
                    return reply(interaction, 'هذا الزر خاص بفريق الدعم.');
                }

                if (ticketClaims.has(interaction.channel.id)) {
                    return reply(interaction, 'هذا التكت مستلم بالفعل.');
                }

                ticketClaims.set(interaction.channel.id, interaction.user.id);
                return reply(interaction, `تم استلام التكت بواسطة ${interaction.user}.`);
            }

            return;
        }

        if (!interaction.isChatInputCommand()) return;

        const name = interaction.commandName;
        const guild = interaction.guild;

        if (!guild) return reply(interaction, 'هذا الأمر يعمل داخل السيرفر فقط.');

        const botMember = guild.members.me;
        const reason = interaction.options.getString('السبب') || 'بدون سبب';

        // المعلومات العامة
        if (name === 'بنق') {
            return reply(interaction, `سرعة استجابة MAGMA SYSTEM: ${client.ws.ping}ms`);
        }

        if (name === 'مساعدة') {
            return reply(interaction,
                '**MAGMA SYSTEM — قائمة الأوامر**\n' +
                'الإدارة: تحذير، طرد، حظر، فك_الحظر، مهلة، ازالة_المهلة، مسح، قفل، فتح، تبطيء\n' +
                'الحماية: الحماية، اعدادات_الحماية، منع_الروابط، منع_السبام، القائمة_البيضاء، ازالة_البيضاء، سجل_الحماية، حالة_الحماية\n' +
                'التكت: اعداد_التكت، اغلاق_التكت، استلام_التكت، اضافة_عضو، حذف_عضو\n' +
                'متقدم: اعلان، رسالة_خاصة، تعيين_رتبة، ازالة_رتبة، تعيين_روم، نسخ_الاعدادات، احصائيات_النظام\n' +
                'الأعضاء: ملفي، معلومات_عضو، صورة_عضو، بنر_عضو، اقتراح\n' +
                'المعلومات: مساعدة، بنق، معلومات_السيرفر، معلومات_البوت، عدد_الاعضاء'
            );
        }

        if (name === 'معلومات_البوت') {
            return reply(interaction,
                `**MAGMA SYSTEM**\nالسيرفرات: ${client.guilds.cache.size}\nعدد الأوامر: 40\nمدة التشغيل: ${Math.floor(client.uptime / 1000)} ثانية`
            );
        }

        if (name === 'معلومات_السيرفر') {
            return reply(interaction,
                `**${guild.name}**\nالأعضاء: ${guild.memberCount}\nالمالك: <@${guild.ownerId}>\nتاريخ الإنشاء: <t:${Math.floor(guild.createdTimestamp / 1000)}:D>`
            );
        }

        if (name === 'عدد_الاعضاء') {
            return reply(interaction, `عدد أعضاء السيرفر: ${guild.memberCount}`);
        }

        // أوامر الأعضاء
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
                    { name: 'تاريخ إنشاء الحساب', value: `<t:${Math.floor(member.user.createdTimestamp / 1000)}:D>` },
                    { name: 'تاريخ دخول السيرفر', value: member.joinedTimestamp ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:D>` : 'غير معروف' }
                );

            return interaction.reply({ embeds: [embed], ephemeral: true });
        }

        if (name === 'صورة_عضو') {
            const user = interaction.options.getUser('عضو') || interaction.user;
            return reply(interaction, user.displayAvatarURL({ size: 1024 }));
        }

        if (name === 'بنر_عضو') {
            const user = await client.users.fetch(
                interaction.options.getUser('عضو')?.id || interaction.user.id,
                { force: true }
            );

            return reply(interaction, user.bannerURL({ size: 1024 }) || 'هذا الحساب ما عنده بنر.');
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
            return reply(interaction, 'تم إرسال اقتراحك، شكراً لمشاركتك.');
        }

        // أوامر الإدارة
        const moderationCommands = [
            'تحذير', 'طرد', 'حظر', 'فك_الحظر',
            'مهلة', 'ازالة_المهلة', 'مسح', 'قفل', 'فتح', 'تبطيء'
        ];

        if (moderationCommands.includes(name)) {
            if (!hasPermission(interaction, PermissionFlagsBits.ManageGuild)) {
                return reply(interaction, 'ما عندك صلاحية استخدام أوامر الإدارة.');
            }

            if (name === 'تحذير') {
                const member = await getMember(interaction);
                if (!member) return reply(interaction, 'العضو غير موجود.');
                await logAction(interaction, 'تحذير', member.user.tag, reason);
                return reply(interaction, `تم تسجيل تحذير على ${member.user.tag}. السبب: ${reason}`);
            }

            if (name === 'طرد' || name === 'حظر') {
                const member = await getMember(interaction);
                if (!member) return reply(interaction, 'العضو غير موجود.');
                if (member.id === interaction.user.id || member.id === client.user.id) {
                    return reply(interaction, 'لا يمكن تنفيذ الأمر على هذا العضو.');
                }

                if (member.roles.highest.position >= interaction.member.roles.highest.position) {
                    return reply(interaction, 'رتبة العضو أعلى من رتبتك أو مساوية لها.');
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

                await logAction(interaction, name, member.user.tag, reason);
                return reply(interaction, `تم ${name} العضو ${member.user.tag}.`);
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
                await logAction(interaction, 'مهلة', member.user.tag, reason);
                return reply(interaction, `تم إعطاء ${member.user.tag} مهلة ${minutes} دقيقة.`);
            }

            if (name === 'ازالة_المهلة') {
                const member = await getMember(interaction);
                if (!member) return reply(interaction, 'العضو غير موجود.');
                await member.timeout(null);
                return reply(interaction, `تمت إزالة المهلة عن ${member.user.tag}.`);
            }

            if (name === 'مسح') {
                const amount = interaction.options.getInteger('العدد');
                if (!botMember.permissions.has(PermissionFlagsBits.ManageMessages)) {
                    return reply(interaction, 'البوت يحتاج صلاحية إدارة الرسائل.');
                }
                const deleted = await interaction.channel.bulkDelete(amount, true);
                return reply(interaction, `تم مسح ${deleted.size} رسالة.`);
            }

            if (name === 'قفل' || name === 'فتح') {
                if (!botMember.permissions.has(PermissionFlagsBits.ManageChannels)) {
                    return reply(interaction, 'البوت يحتاج صلاحية إدارة القنوات.');
                }
                await interaction.channel.permissionOverwrites.edit(
                    guild.roles.everyone,
                    { SendMessages: name === 'فتح' ? null : false }
                );
                return reply(interaction, name === 'قفل' ? 'تم قفل الروم.' : 'تم فتح الروم.');
            }

            if (name === 'تبطيء') {
                const seconds = interaction.options.getInteger('الثواني');
                await interaction.channel.setRateLimitPerUser(seconds);
                return reply(interaction, `تم ضبط التبطيء على ${seconds} ثانية.`);
            }
        }

        // الحماية
        if ([
            'الحماية', 'اعدادات_الحماية', 'منع_الروابط', 'منع_السبام',
            'القائمة_البيضاء', 'ازالة_البيضاء', 'سجل_الحماية', 'حالة_الحماية'
        ].includes(name)) {
            if (!hasPermission(interaction, PermissionFlagsBits.ManageGuild)) {
                return reply(interaction, 'ما عندك صلاحية إدارة إعدادات الحماية.');
            }

            const config = getSecurity(guild.id);

            if (name === 'الحماية') {
                config.enabled = interaction.options.getBoolean('تشغيل');
                return reply(interaction, `تم ${config.enabled ? 'تشغيل' : 'إيقاف'} نظام الحماية.`);
            }

            if (name === 'منع_الروابط') {
                config.links = interaction.options.getBoolean('تشغيل');
                return reply(interaction, `منع الروابط: ${config.links ? 'مفعل' : 'متوقف'}.`);
            }

            if (name === 'منع_السبام') {
                config.spam = interaction.options.getBoolean('تشغيل');
                return reply(interaction, `منع السبام: ${config.spam ? 'مفعل' : 'متوقف'}.`);
            }

            if (name === 'القائمة_البيضاء') {
                const user = interaction.options.getUser('عضو');
                getWhitelist(guild.id).add(user.id);
                return reply(interaction, `تمت إضافة ${user.tag} للقائمة البيضاء.`);
            }

            if (name === 'ازالة_البيضاء') {
                const user = interaction.options.getUser('عضو');
                getWhitelist(guild.id).delete(user.id);
                return reply(interaction, `تمت إزالة ${user.tag} من القائمة البيضاء.`);
            }

            if (name === 'سجل_الحماية') {
                const logs = securityLogs.get(guild.id) || [];
                return reply(interaction, logs.length ? logs.join('\n') : 'لا يوجد سجل حماية بعد.');
            }

            if (name === 'حالة_الحماية' || name === 'اعدادات_الحماية') {
                return reply(interaction,
                    `**حالة الحماية**\nالنظام: ${config.enabled ? 'يعمل' : 'متوقف'}\n` +
                    `منع الروابط: ${config.links ? 'مفعل' : 'متوقف'}\n` +
                    `منع السبام: ${config.spam ? 'مفعل' : 'متوقف'}\n` +
                    `القائمة البيضاء: ${getWhitelist(guild.id).size} عضو`
                );
            }
        }

        // نظام التكت
        if ([
            'اعداد_التكت', 'اغلاق_التكت', 'استلام_التكت',
            'اضافة_عضو', 'حذف_عضو'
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
                            .setDescription('اضغط الزر بالأسفل لفتح تكت والتواصل مع فريق الدعم.')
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
                    return reply(interaction, 'هذا الأمر لصاحب التكت أو الإدارة.');
                }
                await reply(interaction, 'سيتم حذف التكت بعد 3 ثوانٍ.');
                setTimeout(() => interaction.channel.delete().catch(() => {}), 3000);
                return;
            }

            if (name === 'استلام_التكت') {
                if (!hasPermission(interaction, PermissionFlagsBits.ManageChannels)) {
                    return reply(interaction, 'هذا الأمر لفريق الدعم.');
                }
                if (ticketClaims.has(interaction.channel.id)) {
                    return reply(interaction, 'التكت مستلم بالفعل.');
                }
                ticketClaims.set(interaction.channel.id, interaction.user.id);
                return reply(interaction, 'تم استلام التكت.');
            }

            const ownerId = ticketOwners.get(interaction.channel.id);
            if (!ownerId) return reply(interaction, 'هذا الروم ليس تكتاً معروفاً.');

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
                return reply(interaction, `تمت إضافة ${member} للتكت.`);
            }

            await interaction.channel.permissionOverwrites.delete(member.id);
            return reply(interaction, `تم حذف ${member} من التكت.`);
        }

        // الأنظمة المتقدمة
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
            return reply(interaction, `رسالتك الخاصة:\n${text}`);
        }

        if (name === 'تعيين_رتبة' || name === 'ازالة_رتبة') {
            if (!hasPermission(interaction, PermissionFlagsBits.ManageRoles)) {
                return reply(interaction, 'تحتاج صلاحية إدارة الرتب.');
            }

            const member = await getMember(interaction);
            const role = interaction.options.getRole('رتبة');

            if (!member) return reply(interaction, 'العضو غير الموجود.');
            if (role.position >= botMember.roles.highest.position) {
                return reply(interaction, 'رتبة البوت يجب أن تكون أعلى من الرتبة المطلوبة.');
            }

            if (name === 'تعيين_رتبة') await member.roles.add(role);
            else await member.roles.remove(role);

            return reply(interaction, `تم ${name === 'تعيين_رتبة' ? 'إعطاء' : 'إزالة'} رتبة ${role.name} للعضو.`);
        }

        if (name === 'تعيين_روم') {
            if (!isAdmin(interaction)) return reply(interaction, 'هذا الأمر للمالك أو الإدارة العليا.');

            const system = interaction.options.getString('النظام');
            const channel = interaction.options.getChannel('روم');

            if (!systemChannels.has(guild.id)) systemChannels.set(guild.id, new Map());
            systemChannels.get(guild.id).set(system, channel.id);

            return reply(interaction, `تم تعيين ${channel} لنظام ${system}.`);
        }

        if (name === 'نسخ_الاعدادات') {
            if (!isAdmin(interaction)) return reply(interaction, 'هذا الأمر للمالك فقط.');

            const config = getSecurity(guild.id);
            return reply(interaction,
                `**ملخص إعدادات MAGMA**\n` +
                `الحماية: ${config.enabled}\n` +
                `الروابط: ${config.links}\n` +
                `السبام: ${config.spam}\n` +
                `القنوات المعينة: ${systemChannels.get(guild.id)?.size || 0}\n` +
                `ملاحظة: هذا ملخص مؤقت، وليس ملف نسخ احتياطي دائم.`
            );
        }

        if (name === 'احصائيات_النظام') {
            return reply(interaction,
                `**إحصائيات MAGMA SYSTEM**\n` +
                `السيرفر: ${guild.name}\nالأعضاء: ${guild.memberCount}\n` +
                `القنوات: ${guild.channels.cache.size}\n` +
                `الرتب: ${guild.roles.cache.size}\n` +
                `التكتات المفتوحة المعروفة: ${ticketOwners.size}`
            );
        }

    } catch (error) {
        console.error('Command Error:', error);

        if (interaction.isRepliable()) {
            const message = 'صار خطأ أثناء تنفيذ الأمر. تأكد من صلاحيات البوت وإعدادات الروم.';
            if (interaction.deferred || interaction.replied) {
                await interaction.followUp({ content: message, ephemeral: true }).catch(() => {});
            } else {
                await interaction.reply({ content: message, ephemeral: true }).catch(() => {});
            }
        }
    }
});

// الحماية التلقائية والذكاء الاصطناعي
client.on(Events.MessageCreate, async message => {
    if (message.author.bot || !message.guild) return;

    const config = getSecurity(message.guild.id);
    const exempt =
        getWhitelist(message.guild.id).has(message.author.id) ||
        message.member?.permissions.has(PermissionFlagsBits.ManageMessages);

    // الحماية من الروابط والسبام
    if (config.enabled && !exempt) {
        if (config.links && /(https?:\/\/|www\.|discord\.gg\/)/i.test(message.content)) {
            await message.delete().catch(() => {});
            logSecurity(message.guild.id, `تم حذف رابط من ${message.author.tag}`);
            return;
        }

        if (config.spam) {
            const key = `${message.guild.id}:${message.author.id}`;
            const now = Date.now();
            const timestamps = (spamTracker.get(key) || [])
                .filter(time => now - time < 5000);

            timestamps.push(now);
            spamTracker.set(key, timestamps);

            if (timestamps.length >= 5) {
                await message.delete().catch(() => {});
                const botMember = message.guild.members.me;

                if (botMember?.permissions.has(PermissionFlagsBits.ModerateMembers)) {
                    await message.member.timeout(10 * 60 * 1000, 'MAGMA Anti-Spam').catch(() => {});
                }

                spamTracker.delete(key);
                logSecurity(message.guild.id, `تم رصد سبام من ${message.author.tag}`);
                return;
            }
        }
    }

    // الذكاء الاصطناعي: فقط عند منشن البوت أو الرد عليه
    const mentioned = message.mentions.has(client.user);
    let repliedToBot = false;

    if (message.reference?.messageId) {
        try {
            const original = await message.fetchReference();
            repliedToBot = original.author.id === client.user.id;
        } catch {}
    }

    if (!mentioned && !repliedToBot) return;

    // تجاهل أي معالجة مكررة للرسالة نفسها
    if (handledAiMessages.has(message.id)) return;

    handledAiMessages.add(message.id);

    // الاحتفاظ بآخر 2000 رسالة تمت معالجتها
    if (handledAiMessages.size > 2000) {
        const oldestMessageId = handledAiMessages.values().next().value;
        handledAiMessages.delete(oldestMessageId);
    }

    const question = message.content
        .replace(/<@!?\d+>/g, '')
        .trim();

    if (/منو (صنعك|سواك|مطورك)|مين (صنعك|عملك)|من (صنعك|طورك)|من هو مطورك/i.test(question)) {
        const creatorId = process.env.CREATOR_ID;

        if (!creatorId) {
            return message.reply('صانعي شخص مميز، بس معرفه مو مضبوط عندي.');
        }

        return message.reply({
            content:
                `صانعي ومطوري هو <@${creatorId}>.\n` +
                'هو صاحب فكرة MAGMA SYSTEM والعقل اللي ورا هذا النظام. عنده إبداع وطموح وذوق مميز، وكل الاحترام والتقدير إله!',
            allowedMentions: { users: [creatorId] }
        });
    }

    if (!process.env.GROQ_API_KEY) {
        return message.reply('مفتاح Groq غير مضبوط في GitHub Secrets.');
    }

    if (!question) {
        return message.reply('هلا بيك، شتحتاج؟ آني MAGMA AI وحاضر أساعدك.');
    }

    try {
        await message.channel.sendTyping();

        const response = await fetch(
            'https://api.groq.com/openai/v1/chat/completions',
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${process.env.GROQ_API_KEY}`
                },
                body: JSON.stringify({
                    model: 'openai/gpt-oss-20b',
                    messages: [
                        {
                            role: 'system',
                            content:
                                'أنت MAGMA AI، المساعد الذكي الرسمي لسيرفر MAGMA. ' +
                                'تحدث باللهجة العراقية الطبيعية دائماً، واستخدم تعابير مفهومة. ' +
                                'كن محترماً وواضحاً ومختصراً. لا تدّعي أنك إنسان أو تملك صلاحيات إدارية.'
                        },
                        {
                            role: 'user',
                            content: question.slice(0, 2000)
                        }
                    ],
                    max_completion_tokens: 500,
                    temperature: 0.7
                })
            }
        );

        const data = await response.json();

        if (!response.ok) {
            console.error('Groq API Error:', data);
            return message.reply('صار خلل بالاتصال بالذكاء الاصطناعي. جرّب بعد شوي.');
        }

        const answer = data.choices?.[0]?.message?.content;

        if (!answer) {
            return message.reply('ما حصلت جواب مناسب هالمرة.');
        }

        return message.reply({
            content: answer.slice(0, 1900),
            allowedMentions: { parse: [] }
        });

    } catch (error) {
        console.error('MAGMA AI Error:', error);
        return message.reply('ما كدرت أتصل بالذكاء الاصطناعي، حاول بعدين.');
    }
});

client.on(Events.Error, error => {
    console.error('MAGMA SYSTEM Error:', error);
});

client.login(process.env.DISCORD_TOKEN);
