
const {
    REST,
    Routes,
    SlashCommandBuilder,
    PermissionFlagsBits,
    ChannelType
} = require('discord.js');

const commands = [];

const user = (name = 'عضو') =>
    option => option.setName('عضو')
        .setDescription(`اختر ${name}`)
        .setRequired(true);

const reason = option =>
    option.setName('السبب')
        .setDescription('سبب تنفيذ الأمر')
        .setRequired(false);

const text = (name, description, required = true) =>
    option => option.setName(name)
        .setDescription(description)
        .setRequired(required);

const channel = option =>
    option.setName('روم')
        .setDescription('اختر الروم')
        .addChannelTypes(ChannelType.GuildText)
        .setRequired(true);

const role = option =>
    option.setName('رتبة')
        .setDescription('اختر الرتبة')
        .setRequired(true);

function add(name, description, options = []) {
    const command = new SlashCommandBuilder()
        .setName(name)
        .setDescription(description);

    for (const build of options) {
        build(command);
    }

    commands.push(command.toJSON());
}

const memberReason = [
    command => command.addUserOption(user()),
    command => command.addStringOption(reason)
];

// ==========================================
// الإدارة والإشراف
// ==========================================

add('تحذير', 'إعطاء تحذير لعضو', memberReason);
add('طرد', 'طرد عضو من السيرفر', memberReason);
add('حظر', 'حظر عضو من السيرفر', memberReason);

add('فك_الحظر', 'إلغاء حظر عضو', [
    command => command.addStringOption(text('معرف', 'معرف العضو المحظور'))
]);

add('مهلة', 'إعطاء عضو مهلة', [
    command => command.addUserOption(user()),
    command => command.addIntegerOption(o =>
        o.setName('الدقائق')
            .setDescription('مدة المهلة بالدقائق')
            .setRequired(true)
            .setMinValue(1)
            .setMaxValue(40320)),
    command => command.addStringOption(reason)
]);

add('ازالة_المهلة', 'إزالة المهلة عن عضو', [
    command => command.addUserOption(user())
]);

add('مسح', 'مسح الرسائل', [
    command => command.addIntegerOption(o =>
        o.setName('العدد')
            .setDescription('عدد الرسائل من 1 إلى 100')
            .setRequired(true)
            .setMinValue(1)
            .setMaxValue(100))
]);

add('قفل', 'قفل الروم');
add('فتح', 'فتح الروم');

add('تبطيء', 'تحديد وقت بين الرسائل', [
    command => command.addIntegerOption(o =>
        o.setName('الثواني')
            .setDescription('المدة بالثواني')
            .setRequired(true)
            .setMinValue(0)
            .setMaxValue(21600))
]);

// ==========================================
// الحماية والأمان
// ==========================================

add('الحماية', 'تشغيل أو إيقاف الحماية', [
    command => command.addBooleanOption(o =>
        o.setName('تشغيل')
            .setDescription('تشغيل الحماية أو إيقافها')
            .setRequired(true))
]);

add('اعدادات_الحماية', 'إعدادات نظام الحماية');

add('منع_الروابط', 'إعداد منع الروابط', [
    command => command.addBooleanOption(o =>
        o.setName('تشغيل')
            .setDescription('تشغيل أو إيقاف منع الروابط')
            .setRequired(true))
]);

add('منع_السبام', 'إعداد منع السبام', [
    command => command.addBooleanOption(o =>
        o.setName('تشغيل')
            .setDescription('تشغيل أو إيقاف منع السبام')
            .setRequired(true))
]);

add('القائمة_البيضاء', 'إضافة عضو للقائمة البيضاء', [
    command => command.addUserOption(user())
]);

add('ازالة_البيضاء', 'إزالة عضو من القائمة البيضاء', [
    command => command.addUserOption(user())
]);

add('سجل_الحماية', 'عرض سجل الحماية');
add('حالة_الحماية', 'عرض حالة الحماية');

// ==========================================
// التكتات
// ==========================================

add('اعداد_التكت', 'إعداد نظام التكتات', [
    command => command.addChannelOption(channel),
    command => command.addRoleOption(role)
]);

add('اغلاق_التكت', 'إغلاق التكت الحالي');
add('استلام_التكت', 'استلام التكت');

add('اضافة_عضو', 'إضافة عضو للتكت', [
    command => command.addUserOption(user())
]);

add('حذف_عضو', 'حذف عضو من التكت', [
    command => command.addUserOption(user())
]);

// ==========================================
// الإعلانات والأنظمة المتقدمة
// ==========================================

add('اعلان', 'نشر إعلان في روم إعلانات MAGMA', [
    command => command.addStringOption(text('النص', 'محتوى الإعلان'))
]);

add('رسالة_خاصة', 'إرسال رسالة خاصة للأعضاء', [
    command => command.addStringOption(text('النص', 'محتوى الرسالة'))
]);

add('تعيين_رتبة', 'إعطاء رتبة لعضو', [
    command => command.addUserOption(user()),
    command => command.addRoleOption(role)
]);

add('ازالة_رتبة', 'إزالة رتبة من عضو', [
    command => command.addUserOption(user()),
    command => command.addRoleOption(role)
]);

add('تعيين_روم', 'تحديد روم للنظام', [
    command => command.addStringOption(text('النظام', 'اسم النظام')),
    command => command.addChannelOption(channel)
]);

add('نسخ_الاعدادات', 'حفظ إعدادات السيرفر');
add('احصائيات_النظام', 'عرض إحصائيات النظام');

// ==========================================
// الأعضاء
// ==========================================

add('ملفي', 'عرض ملفك الشخصي');

add('معلومات_عضو', 'عرض معلومات عضو', [
    command => command.addUserOption(user())
]);

add('صورة_عضو', 'عرض صورة عضو', [
    command => command.addUserOption(user())
]);

add('بنر_عضو', 'عرض بنر عضو', [
    command => command.addUserOption(user())
]);

add('اقتراح', 'إرسال اقتراح للإدارة', [
    command => command.addStringOption(text('النص', 'اكتب اقتراحك'))
]);

// ==========================================
// المعلومات
// ==========================================

add('مساعدة', 'عرض قائمة أوامر MAGMA SYSTEM');
add('بنق', 'معرفة سرعة استجابة البوت');
add('معلومات_السيرفر', 'عرض معلومات السيرفر');
add('معلومات_البوت', 'عرض معلومات MAGMA SYSTEM');
add('عدد_الاعضاء', 'عرض عدد أعضاء السيرفر');

// ==========================================
// نظام العملة
// ==========================================

add('رصيدي', 'عرض رصيد MAGMA الخاص بك');

add('تحويل', 'تحويل MAGMA إلى عضو', [
    command => command.addUserOption(user()),
    command => command.addIntegerOption(o =>
        o.setName('المبلغ')
            .setDescription('مبلغ MAGMA المراد تحويله')
            .setRequired(true)
            .setMinValue(1))
]);

add('توب_ماغما', 'عرض أغنى أعضاء السيرفر');

add('اضافة_ماغما', 'إضافة MAGMA لعضو', [
    command => command.addUserOption(user()),
    command => command.addIntegerOption(o =>
        o.setName('المبلغ')
            .setDescription('كمية MAGMA')
            .setRequired(true)
            .setMinValue(1))
]);

add('سحب_ماغما', 'سحب MAGMA من عضو', [
    command => command.addUserOption(user()),
    command => command.addIntegerOption(o =>
        o.setName('المبلغ')
            .setDescription('كمية MAGMA')
            .setRequired(true)
            .setMinValue(1))
]);

add('حساب_بروبوت', 'حساب قيمة MAGMA مقابل ProBot', [
    command => command.addIntegerOption(o =>
        o.setName('المبلغ')
            .setDescription('كمية MAGMA')
            .setRequired(true)
            .setMinValue(1))
]);

add('تحويل_بروبوت', 'إرسال طلب تحويل MAGMA إلى ProBot', [
    command => command.addIntegerOption(o =>
        o.setName('المبلغ')
            .setDescription('مبلغ MAGMA الذي تريد تحويله')
            .setRequired(true)
            .setMinValue(1))
]);

// ==========================================
// نظام الإنفايت
// ==========================================

add('انفايت', 'عرض دعواتك ومكافآت MAGMA المتاحة');

// ==========================================
// قيفواي MAGMA
// ==========================================

add('قيفواي', 'إنشاء قيفواي MAGMA تلقائي', [
    command => command.addIntegerOption(o =>
        o.setName('المبلغ')
            .setDescription('إجمالي جائزة MAGMA')
            .setRequired(true)
            .setMinValue(1)),

    command => command.addStringOption(o =>
        o.setName('المدة')
            .setDescription('مثال: 10m أو 2h أو 1d')
            .setRequired(true)),

    command => command.addIntegerOption(o =>
        o.setName('الفائزين')
            .setDescription('عدد الفائزين')
            .setRequired(true)
            .setMinValue(1)
            .setMaxValue(20))
]);

add('انهاء_قيفواي', 'إنهاء قيفواي واختيار الفائزين', [
    command => command.addStringOption(o =>
        o.setName('المعرف')
            .setDescription('معرف القيفواي')
            .setRequired(true))
]);

add('اعادة_سحب', 'إعادة السحب لقيفواي', [
    command => command.addStringOption(o =>
        o.setName('المعرف')
            .setDescription('معرف القيفواي')
            .setRequired(true))
]);

// ==========================================
// تسجيل الأوامر داخل السيرفر فقط
// ==========================================

const rest = new REST({ version: '10' })
    .setToken(process.env.DISCORD_TOKEN);

(async () => {
    try {
        console.log(`جاري تسجيل ${commands.length} أمراً...`);

        await rest.put(
            Routes.applicationGuildCommands(
                process.env.CLIENT_ID,
                process.env.GUILD_ID
            ),
            { body: commands }
        );

        console.log(`تم تسجيل ${commands.length} أمراً بنجاح!`);
    } catch (error) {
        console.error('فشل تسجيل الأوامر:', error);
        process.exitCode = 1;
    }
})();
