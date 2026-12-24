import type { WhatsNewItem } from "./whats-new"

/**
 * What's new for the Super Admin only (LATER_CHANGES_PLAN.md §7.44; DESIGN.md
 * §5.5): what went live with its PR numbers and the technical detail people
 * in a company aren't shown, such as migrations, permissions and who was given
 * them, and company switches and their defaults. Newest first, in English and
 * Arabic, with Arabic digits in Arabic.
 *
 * Read on the server only: `/api/version` sends these to a signed-in Super
 * Admin and to nobody else, so no browser of a company's people loads them.
 */
export type AdminNewsItem = WhatsNewItem & { prs: number[] }

export const WHATS_NEW_ADMIN: AdminNewsItem[] = [
    {
        on: "2026-12-24",
        prs: [610],
        en: "Company reports: a button on the dashboard opens the week's report, with what waits for a decision, overdue work, client records expired or expiring within 30 days, and last week's top performers from 2 rated works. It's for the company's owners, or its Admins while no owner is marked, and each part still follows its reader's permissions. It's off for every company until it's turned on in the company's settings, General tab (companyReportsOn), and the change is in the audit log. Its numbers come from GET /api/company-reports/week. No migration of its own and no new permission.",
        ar: "تقارير الشركة: زر في لوحة التحكم يفتح تقرير الأسبوع، وفيه ما يحتاج إلى قرار، والأعمال المتأخرة، وسجلات العملاء المنتهية والتي تنتهي خلال ٣٠ يومًا، وأعلى أداء في الأسبوع الماضي من عملين مُقيَّمين. يظهر لملاك الشركة، أو للمسؤولين فيها إلى أن يُحدَّد مالك، ويتبع كل جزء صلاحيات من يقرؤه. وهو متوقف في كل الشركات حتى يُشغَّل من إعدادات الشركة، تبويب عام (companyReportsOn)، ويُسجَّل التغيير في سجل المراجعة. وتأتي أرقامه من GET /api/company-reports/week. دون ترحيل خاص به أو صلاحية جديدة.",
    },
    {
        on: "2026-12-24",
        prs: [605],
        en: "Home's overview is in the new order: Needs your decision, overdue work, client records, top performers beside the task donut, then bonuses and deductions. What waits is counted in one place (lib/services/decisions.service.ts), each queue only for whoever decides it, so task reviews no longer show to someone who sees tasks without the review permission. Employee requests are the side bar's own count. Overdue numbers follow each list's Overdue filter. The task completion number is gone, and the donut is smaller with the same look. No migration and no new permission.",
        ar: "أصبحت لوحة التحكم لمن يدير غيره بالترتيب الجديد: بحاجة لقرارك، ثم الأعمال المتأخرة، ثم سجلات العملاء، ثم أعلى أداء وبجواره مخطط حالة المهام، ثم المكافآت والخصومات. ويُحسب ما ينتظر القرار في مكان واحد (lib/services/decisions.service.ts)، ولا يظهر كل عدد إلا لمن يملك قراره، فلم تعد مراجعات المهام تظهر لمن يرى المهام دون صلاحية المراجعة. وعدد طلبات الموظفين هو نفسه الظاهر في القائمة الجانبية. وتتبع أعداد المتأخر تصفية «متأخرة» في كل قائمة. وأُزيل رقم إكمال المهام، وصغُر المخطط مع بقاء شكله. دون ترحيل لقاعدة البيانات أو صلاحية جديدة.",
    },
    {
        on: "2026-12-24",
        prs: [601],
        en: "Employee appraisal has a period: last month, this month, last year, this year, all time, or a custom one on the Employees page and a person's page. It's kept in the page's address, on the company's own calendar, and everything opens on this month; the Employees list was all time before. Places need 3 rated in the period, are worked out before the search and filters, and for a Team Leader are their team's. The Performance card loads from its own route, GET /api/users/[id]/appraisal. Companies with the appraisal off see no change. No migration and no new permission.",
        ar: "أصبح لتقييم أداء الموظفين فترة: الشهر الماضي أو هذا الشهر أو العام الماضي أو هذا العام أو كل الفترات، أو فترة مخصصة في صفحة الموظفين وصفحة الموظف. وتُحفظ الفترة في عنوان الصفحة وتُحسب بتقويم الشركة، وتُفتح كل الشاشات على هذا الشهر، بعد أن كانت قائمة الموظفين تعرض كل الفترات. ويتطلب المركز ٣ أعمال مُقيَّمة في الفترة، ويُحسب قبل البحث والتصفية، ويكون لقائد الفريق ضمن فريقه. وتُحمَّل بطاقة الأداء من مسار مستقل: GET /api/users/[id]/appraisal. ولا يتغير شيء في الشركات التي أوقفت التقييم. دون ترحيل لقاعدة البيانات أو صلاحية جديدة.",
    },
    {
        on: "2026-12-23",
        prs: [597],
        en: "Approving or rejecting an expense, and approving a client expense, can be rolled back from its entry in the audit log, by a Super Admin only. A dialog says what will happen and asks for a reason and an authenticator code every time. The expense goes back to waiting for approval, whose it is is notified, and the rollback has an entry of its own with its reason. Where the expense was paid back, added to a payslip or issued to the client since, the button is off and says why. No migration and no new permission.",
        ar: "يمكن التراجع عن اعتماد المصروف أو رفضه، وعن اعتماد مصروف العميل، من الإدخال نفسه في سجل المراجعة، وذلك للمسؤول العام فقط. توضح نافذة التأكيد ما سيحدث، وتطلب سببًا ورمز تطبيق المصادقة في كل مرة. يعود المصروف إلى حالة «بانتظار الاعتماد»، ويصل إشعار إلى صاحبه، ويُسجَّل التراجع بإدخال مستقل مع سببه. وإذا سُدّد المصروف أو أُضيف إلى قسيمة راتب أو صدر للعميل بعد ذلك، يظهر الزر معطّلًا مع السبب. دون ترحيل لقاعدة البيانات أو صلاحية جديدة.",
    },
    {
        on: "2026-12-23",
        prs: [596],
        en: "The audit log now covers every act: an obligation created, comments on it, payslips sent and by whom, a final settlement sent again, a password changed, two-factor turned on or off, trusted devices added and removed, the client portal's too, and an import template uploaded. A deleted task, obligation, record or employee keeps what it was, and a changed client or record says what it was before. Reviewing, paying, transferring, importing or deleting tasks, deleting a request and asking for leave write one entry each, not two. A test stops a new act from being added without one. No migration and no new permission.",
        ar: "يغطي سجل المراجعة الآن جميع العمليات: إنشاء الالتزام والتعليق عليه، وإرسال قسائم الراتب ومن أرسلها، وإعادة إرسال التسوية النهائية، وتغيير كلمة المرور، وتفعيل المصادقة الثنائية وإيقافها، وإضافة الأجهزة الموثوقة وإزالتها، وفي بوابة العملاء أيضًا، ورفع نموذج الاستيراد. ويحتفظ حذف المهمة أو الالتزام أو السجل أو الموظف بما كان عليه، ويوضح تعديل العميل أو السجل القيم السابقة. وتُسجَّل مراجعة المهام وصرفها ونقلها واستيرادها وحذفها وحذف الطلب وطلب الإجازة بإدخال واحد بدلًا من اثنين. ويمنع اختبار آلي إضافة أي عملية جديدة دون إدخال. دون ترحيل لقاعدة البيانات أو صلاحية جديدة.",
    },
    {
        on: "2026-12-23",
        prs: [595],
        en: "The audit log keeps what had no entry: a contract ended, someone reinstated, a status changed on its date, a cash account opened, added to, adjusted or a transfer reversed, task requests sent and decided, requests for more time, and a name change asked for. A changed client expense, a deleted task cost or file, a payment status, leave taken out of salary and a month's suspended days now say what they were before. Deleting an item from a task writes one entry, not two. No migration and no new permission.",
        ar: "يحفظ سجل المراجعة ما لم يكن له إدخال: إنهاء التعاقد، وإعادة التعيين، وتغيّر حالة الموظف في موعدها، وفتح حساب نقدي وإضافة رصيد إليه وتسويته وعكس تحويل منه، وإرسال طلبات المهام والبت فيها، وطلبات المهلة الإضافية، وطلب تعديل الاسم. ويوضح الآن ما كان قبل التغيير في مصروف العميل المعدّل، والتكلفة أو الملف المحذوف من مهمة، وحالة الصرف، والإجازة المخصومة من الراتب، وأيام الإيقاف في الشهر. ويُكتب إدخال واحد لا اثنان عند حذف عنصر من مهمة. ولا يوجد ترحيل لقاعدة البيانات ولا صلاحية جديدة.",
    },
    {
        on: "2026-12-23",
        prs: [594],
        en: "The audit log names the company each entry is about, whoever did it, so picking a company also finds what a Super Admin or an automated task did there. With every company listed, each entry says whose it is. Entries can keep a changed field's value before and after, starting with a changed expense. Nothing is pruned before 90 days, whatever number the clean-up is asked for. Entries from before this are still found by who did them. Migration 20270410000000_audit_log_base adds five empty columns to AuditLog (companyId, before, after, links, rollbackOfId) and two indexes. No new permission.",
        ar: "يذكر سجل المراجعة الشركة التي يخصها كل إدخال أيًا كان منفّذه، فيُظهر اختيار شركة أيضًا ما نفّذه Super Admin أو المهام التلقائية فيها. وعند عرض جميع الشركات يوضح كل إدخال الشركة التي يخصها. ويمكن للإدخال أن يحفظ قيمة الحقل قبل التغيير وبعده، بدءًا بتعديل المصروف. ولا يُحذف أي إدخال قبل ٩٠ يومًا مهما كان الرقم المطلوب في التنظيف. وتظل الإدخالات السابقة تظهر حسب منفّذها. ويضيف ترحيل قاعدة البيانات audit_log_base خمسة أعمدة فارغة إلى AuditLog (companyId وbefore وafter وlinks وrollbackOfId) وفهرسين. ولا توجد صلاحية جديدة.",
    },
    {
        on: "2026-12-23",
        prs: [593],
        en: "A month's payroll isn't approved while anyone on it has suspended days nobody decided (SUSPENSION_UNDECIDED), checked again on the figures approval works out last. The tick that let it through is gone, on the page and the server. The Payroll page decides them instead, for whoever holds Prepare or Approve payroll, for a suspension still on, one lifted with no answer, or one a contract's end closed. Each month's decision is a row of its own on the employment record, which suspends nobody; lifting the suspension later asks only about days not yet decided. Approved months don't change, and days a final settlement took aren't asked about. No migration and no new permission.",
        ar: "لا يُعتمد كشف رواتب شهر ما دام فيه من لديه أيام إيقاف دون قرار (SUSPENSION_UNDECIDED)، ويُتحقق من ذلك مرة أخرى على الأرقام التي يحسبها الاعتماد أخيرًا. وأُزيل مربع الإقرار الذي كان يسمح بذلك، من الصفحة ومن الخادم. وبدلًا منه تُحدَّد الأيام من صفحة الرواتب، لمن لديه صلاحية إعداد الرواتب أو اعتمادها، سواء كان الإيقاف مستمرًا أو رُفع دون إجابة أو انتهى بانتهاء العقد. ويُحفظ قرار كل شهر في صف مستقل بسجل التوظيف لا يوقف أحدًا، ولا يسأل رفع الإيقاف لاحقًا إلا عن الأيام التي لم تُحدَّد. ولا تتغير الشهور المعتمدة، ولا يُسأل عن أيام شملتها تسوية نهائية. لا ترحيل ولا صلاحية جديدة.",
    },
    {
        on: "2026-12-23",
        prs: [591],
        en: "Lifting a suspension asks whether its whole days are deducted from the salary or paid, in the profile's form and on the Employees list. Both routes that write a status refuse it unanswered (SUSPENSION_PAY_UNANSWERED); nothing is asked where the package has no Payroll or no whole day passed. The answer goes on the event that lifts it, in a column that was already there, and in the audit log. Days in a month whose payroll is approved stay paid. Suspensions lifted before this stay undecided, and paid. No migration and no new permission.",
        ar: "عند رفع الإيقاف يظهر سؤال عن أيامه الكاملة: تُخصم من الراتب أم تُدفع، في نموذج الملف الشخصي وفي قائمة الموظفين. ويرفض المساران اللذان يكتبان الحالة رفعه دون إجابة (SUSPENSION_PAY_UNANSWERED)، ولا يظهر السؤال إذا كانت الباقة دون رواتب أو لم يمر يوم كامل. وتُحفظ الإجابة مع حدث رفع الإيقاف، في عمود موجود من قبل، وفي سجل المراجعة. وتبقى الأيام الواقعة في شهر اعتُمدت رواتبه مدفوعة. أما الإيقافات المرفوعة قبل ذلك فتبقى دون قرار ومدفوعة. ولا ترحيل ولا صلاحية جديدة.",
    },
    {
        on: "2026-12-23",
        prs: [589],
        en: "Lists keep their place. The page, search, filters and order of the lists that load their own rows are now in the page's address, written without asking the server for the page again. The link above an item's title returns to the address it was opened from, kept in the browser for that tab only, and only ever to the list it names. Companies, All users, Owners and Super admins do it too. Picking another company still starts from the first page. No migration and no new permission.",
        ar: "تحتفظ القوائم بموضعها. أصبحت الصفحة والبحث والتصفية والترتيب في القوائم التي تحمّل صفوفها بنفسها محفوظة في عنوان الصفحة، دون طلب الصفحة من الخادم مرة أخرى. ويعيد الرابط أعلى عنوان العنصر إلى العنوان الذي فُتح منه، ويُحفظ في المتصفح لهذا التبويب فقط، ولا يؤدي إلا إلى القائمة المذكورة فيه. ويشمل ذلك الشركات وكل المستخدمين والملاك والمسؤولين العامين. ويظل اختيار شركة أخرى يبدأ من الصفحة الأولى. لا ترحيل ولا صلاحية جديدة.",
    },
    {
        on: "2026-12-23",
        prs: [588],
        en: "Deleting before approval. Whoever added an expense or recorded a client expense deletes it with no permission. Someone else's, and a recurring fee that has added nothing yet, need the new permission Delete expenses and fees before approval (costs.delete_waiting, for the whole company), which no role holds until you give it. Its holder sees what waits for approval in the company on the Costs page, and can't approve it. Nobody deletes one that's decided. The audit log keeps the amount, name, details, date and whose it was. Permission list 36, no migration.",
        ar: "الحذف قبل الاعتماد. من أضاف مصروفًا أو سجّل مصروف عميل يحذفه دون صلاحية. أما ما أضافه غيره، والأتعاب المتكررة التي لم تُضف شيئًا بعد، فتتطلب الصلاحية الجديدة «حذف المصروفات والأتعاب قبل الاعتماد» (costs.delete_waiting، على مستوى الشركة)، ولا يحملها أي دور حتى تُمنح له. ويرى حاملها في صفحة التكاليف ما ينتظر الاعتماد في الشركة، ولا يمكنه اعتماده. ولا يُحذف ما بُتّ فيه. ويحتفظ سجل المراجعة بالمبلغ والاسم والتفاصيل والتاريخ وصاحب المصروف. قائمة الصلاحيات ٣٦، ولا ترحيل.",
    },
    {
        on: "2026-12-23",
        prs: [587],
        en: "Every list on a client's page comes 5 to a page. Locations, charges, records and tax claims are still paged by the server; people who sign in, sections and issued statements are paged in the browser, from the list the page already had. The Locations, Records and Charged to clients pages keep 20. No migration and no new permission.",
        ar: "تعرض كل قائمة في صفحة العميل ٥ عناصر في الصفحة. وما زال الخادم يقسّم المواقع والمستحقات والسجلات والمطالبات الضريبية إلى صفحات، أما حسابات بوابة العملاء والأقسام والكشوف الصادرة فتُقسَّم في المتصفح من القائمة الموجودة في الصفحة. وتبقى صفحات المواقع وسجلات العملاء والمستحقات على العملاء على ٢٠ عنصرًا. ولا ترحيل ولا صلاحية جديدة.",
    },
    {
        on: "2026-12-22",
        prs: [584],
        en: "Client expenses and Cash accounts built to the approved mockups. A cash account now has its own page, /dashboard/cash-advances/accounts/[accountId], behind the same Manage cash accounts permission, and the list's route also sends each account's newest movement. No migration and no new permission.",
        ar: "بُنيت شاشتا مصروفات العملاء والحسابات النقدية وفق النماذج المعتمدة. وأصبح لكل حساب نقدي صفحة خاصة به تتطلب صلاحية إدارة الحسابات النقدية نفسها، ويُرسل المسار مع القائمة آخر حركة لكل حساب. ولا ترحيل ولا صلاحية جديدة.",
    },
    {
        on: "2026-12-22",
        prs: [583],
        en: "The client portal and the staff client page tidied after a review of what Codex built. A client account's session now also keeps the client's Arabic name, caught up within a minute for those already signed in. Ranges of days are written with plain spaces, so the English statements page is no longer drawn twice. The boxes for a two-factor code lose a dashed frame meant for codes to copy, on every screen that asks for one. No migration and no new permission.",
        ar: "تحسينات على بوابة العملاء وصفحة العميل لدى الموظفين بعد مراجعة ما بناه Codex. وتحفظ جلسة حساب العميل الآن اسم العميل بالعربية أيضًا، ويصل خلال دقيقة إلى من سجّل الدخول من قبل. وتُكتب فترات الأيام بمسافات عادية، فلم تعد صفحة الكشوف بالإنجليزية تُرسم مرتين. وأُزيل من مربعات رمز التحقق إطار متقطع مخصص للرموز المعدّة للنسخ، في كل شاشة تطلب الرمز. ولا ترحيل ولا صلاحية جديدة.",
    },
    {
        on: "2026-12-22",
        prs: [582],
        en: "Staff screens tidied after a review of what Codex built: Client expenses, Cash accounts, Expenses, task requests, nested tasks and task costs. Names stored on costs, custody entries and cash account movements are now shown in Arabic on Arabic pages, looked up by the person's id as the page loads, within their company. A custody transfer's other person still shows as stored, since the entry keeps no id for them. No migration and no new permission.",
        ar: "تحسينات على شاشات الموظفين بعد مراجعة ما بناه Codex: مصروفات العملاء والحسابات النقدية والمصروفات وطلبات المهام والمهام المتداخلة وتكاليف المهام. وتظهر الآن بالعربية في الصفحات العربية الأسماء المحفوظة مع التكاليف وقيود العهدة وحركات الحسابات النقدية، بالبحث عن معرّف الشخص داخل شركته عند تحميل الصفحة. ويبقى اسم الطرف الآخر في تحويل العهدة كما حُفظ لأن القيد لا يحفظ معرّفه. ولا ترحيل ولا صلاحية جديدة.",
    },
    {
        on: "2026-12-22",
        prs: [581],
        en: "Trusting a browser for 30 days now needs a two-factor code taken at sign-in within the last two minutes, for a company's people and Super Admins, as for client accounts. The server checks it from the signed session; before, only the sign-in page did. Nothing changes for whoever ticks it at sign-in. No migration.",
        ar: "أصبح الوثوق بالمتصفح لمدة ٣٠ يومًا يتطلب إدخال رمز المصادقة الثنائية عند تسجيل الدخول خلال آخر دقيقتين، لأشخاص الشركات والمسؤولين العامين، كما هو لحسابات العملاء. ويتحقق الخادم من ذلك من الجلسة الموقّعة، وكانت صفحة تسجيل الدخول وحدها تتحقق منه. ولا يتغير شيء لمن يختار الوثوق عند تسجيل الدخول. ولا ترحيل.",
    },
    {
        on: "2026-12-22",
        prs: [580],
        en: "Trusted browsers end with the password, for a company's people and Super Admins, as they already did for client accounts. Their TrustedDevice rows are revoked in the same write that changes a password, resets a forgotten one, sets or resets someone else's, or turns two-factor off. No migration, and no one signed in now is affected until one of these happens.",
        ar: "تنتهي الثقة بالمتصفحات مع كلمة المرور، لأشخاص الشركات والمسؤولين العامين، كما كانت بالفعل لحسابات العملاء. وتُلغى سجلات TrustedDevice في عملية الحفظ نفسها التي تغيّر كلمة المرور، أو تعيد تعيين كلمة منسية، أو تعيّن كلمة مرور شخص آخر، أو توقف المصادقة الثنائية. ولا ترحيل، ولا يتأثر من سجّل الدخول الآن حتى يحدث أحد هذه الأمور.",
    },
    {
        on: "2026-12-22",
        prs: [573],
        en: "Client portal round 2, step 6, the last: a mobile phone number for every employee, in every company, with the client portal or without. It's kept in User.whatsappNumber, so there's no migration and no new permission. A person with none is sent to /add-mobile-number at their next sign-in, after confirming their email and choosing their password; until they add it, their routes answer EMPLOYEE_MOBILE_SETUP_REQUIRED. Sessions already open carry on until then. The profile's number is sent only to its owner and to whoever may edit their profile.",
        ar: "بوابة العملاء، الجولة الثانية، الخطوة السادسة والأخيرة: رقم هاتف محمول لكل موظف في كل شركة، سواء كانت لديها بوابة العملاء أم لا. ويُحفظ في User.whatsappNumber، فلا ترحيل ولا صلاحية جديدة. ومن ليس له رقم يُحوَّل إلى صفحة إضافة رقم الهاتف المحمول عند تسجيل الدخول التالي، بعد تأكيد بريده واختيار كلمة مروره؛ وحتى يضيفه تردّ مساراته بالرمز EMPLOYEE_MOBILE_SETUP_REQUIRED. وتستمر الجلسات المفتوحة بالفعل حتى ذلك الحين. ولا يُرسَل رقم الصفحة الشخصية إلا لصاحبه ولمن يمكنه تعديل صفحته.",
    },
    {
        on: "2026-12-22",
        prs: [572],
        en: "Client portal round 2, step 5: two-factor for client accounts. Migration 20270409000000_client_portal_two_factor adds ClientAccount.mfaEnabled and mfaSecret (encrypted as staff secrets are), TrustedDevice.clientAccountId, and Company.clientMfaRequired, off to start and changed by whoever holds client_messages.manage. Removing someone's two-factor uses client_accounts.invite and always asks for the staff member's own code. A client account's session is now checked against the database on every request, not once a minute. No new permission.",
        ar: "بوابة العملاء، الجولة الثانية، الخطوة الخامسة: المصادقة الثنائية لحسابات العملاء. يضيف ترحيل client_portal_two_factor إلى ClientAccount العمودين mfaEnabled وmfaSecret (مشفّرًا كأسرار الموظفين)، وإلى TrustedDevice العمود clientAccountId، وإلى Company العمود clientMfaRequired، وهو متوقف في البداية ويغيّره من يملك client_messages.manage. وإزالة المصادقة الثنائية لشخص تستخدم client_accounts.invite وتطلب دائمًا رمز الموظف نفسه. وتُراجَع جلسة حساب العميل الآن في قاعدة البيانات مع كل طلب، لا مرة كل دقيقة. ولا صلاحية جديدة.",
    },
    {
        on: "2026-12-22",
        prs: [571],
        en: "Client portal round 2, step 4: a read-only preview of a client's portal for staff. New permission client_portal.preview (code 125, module TAX_POSITION, company-wide); permission list version 35. Migration 20270408000000_client_portal_preview gives it to every role holding client_accounts.view; a Super Admin always has it. It shows the tax position, shared documents and approved statements without tax.view, records.view or charges.view. The preview is kept in the signed session, one at a time, for 30 minutes; START_CLIENT_PORTAL_PREVIEW and END_CLIENT_PORTAL_PREVIEW go in the audit log, and the nightly prune job ends those nobody closed.",
        ar: "بوابة العملاء، الجولة الثانية، الخطوة الرابعة: معاينة بوابة العميل للقراءة فقط لأشخاص الشركة. صلاحية جديدة client_portal.preview (رقم ١٢٥، في وحدة TAX_POSITION، على مستوى الشركة)؛ وإصدار قائمة الصلاحيات ٣٥. ويعطيها ترحيل client_portal_preview لكل دور يملك client_accounts.view، ويملكها المسؤول العام دائمًا. وتعرض الموقف الضريبي والمستندات المشتركة وكشوف الحساب المعتمدة دون الحاجة إلى tax.view أو records.view أو charges.view. وتُحفظ المعاينة في الجلسة الموقّعة، واحدة في كل مرة، لمدة ٣٠ دقيقة؛ ويُسجَّل بدؤها وانتهاؤها في سجل التدقيق، وتنهي مهمة التنظيف الليلية ما لم يغلقه أحد.",
    },
    {
        on: "2026-12-22",
        prs: [570],
        en: "Client portal round 2, step 3: documents. New permission records.share (code 124, module TAX_POSITION, company-wide); permission list version 34. Migration 20270407000000_client_portal_documents adds ClientSection.sharedWithClientAt and sharedById and gives records.share to every role holding records.edit; 20270407100000_client_document_email_retries adds DocumentReminderEmail (RLS on) for expiry emails the record expiry job retries. Files reach the portal through a checked route, never a storage link.",
        ar: "بوابة العملاء، الجولة الثانية، الخطوة الثالثة: المستندات. صلاحية جديدة records.share (رقم ١٢٤، في وحدة TAX_POSITION، على مستوى الشركة)؛ وإصدار قائمة الصلاحيات ٣٤. ويضيف ترحيل client_portal_documents إلى ClientSection العمودين sharedWithClientAt وsharedById، ويعطي records.share لكل دور يملك records.edit؛ ويضيف ترحيل client_document_email_retries الجدول DocumentReminderEmail (مع RLS) لبريد انتهاء المستندات الذي تعيد مهمة انتهاء السجلات إرساله. وتصل الملفات إلى البوابة عبر مسار يتحقق من الصلاحية، لا رابط تخزين مباشر.",
    },
    {
        on: "2026-12-20",
        prs: [569],
        en: "Client portal round 2, step 2: notifications for a client's people. Notification gets a third recipient, clientAccountId, and Notification_recipient_exactly_one now counts three columns; ClientAccount gets emailNotifications (on by default). Migration 20270406000000_client_portal_notifications. Approving a statement writes one CLIENT_STATEMENT_APPROVED notice per activated account and emails those who kept emails on, while the company's taxUpdateEmails switch is on; undoing the approval deletes the notices. The tax update email now skips people who turned emails off.",
        ar: "بوابة العملاء، الجولة الثانية، الخطوة الثانية: تنبيهات أشخاص العميل. أصبح للتنبيه مستلم ثالث هو clientAccountId، ويعدّ قيد Notification_recipient_exactly_one الآن ثلاثة أعمدة؛ وأُضيف إلى ClientAccount العمود emailNotifications (مفعّل افتراضيًا). ترحيل client_portal_notifications. واعتماد الكشف يكتب تنبيه CLIENT_STATEMENT_APPROVED لكل حساب مفعّل، ويرسل بريدًا لمن أبقى البريد مفعّلًا ما دام مفتاح taxUpdateEmails للشركة مفعّلًا؛ وإلغاء الاعتماد يحذف التنبيهات. وبريد تحديث الموقف الضريبي لم يعد يصل لمن أوقف البريد.",
    },
    {
        on: "2026-12-20",
        prs: [568],
        en: "Client portal round 2, step 1: statement approval and the portal's Statements tab. New permissions client_statements.approve (code 122, built-in Admin only, not offered in the role editor, and never to whoever issued the copy) and client_statements.delete (code 123); the migration 20270405000000_client_portal_statements adds the approval columns to IssuedClientStatement, links ClientExpense to its copy (issuedStatementId, backfilled), and gives both permissions to the built-in Admin role. Permission list version 33. Receipts reach the portal through a checked route, never a storage link.",
        ar: "بوابة العملاء، الجولة الثانية، الخطوة الأولى: اعتماد كشف الحساب وتبويب كشوف الحساب في البوابة. صلاحيتان جديدتان: client_statements.approve (رقم ١٢٢، للمدير المدمج فقط، لا تظهر في محرر الأدوار، ولا يعتمد بها من أصدر الكشف) وclient_statements.delete (رقم ١٢٣)؛ ويضيف ترحيل client_portal_statements أعمدة الاعتماد إلى IssuedClientStatement، ويربط ClientExpense بكشفه (issuedStatementId مع ملء القديم)، ويعطي الصلاحيتين لدور المدير المدمج. إصدار قائمة الصلاحيات ٣٣. وتصل الإيصالات إلى البوابة عبر مسار يتحقق من الصلاحية، لا رابط تخزين مباشر.",
    },
    {
        on: "2026-12-17",
        prs: [557],
        en: "Recurring client fees (§7.61), built to the approved mockup: a schedule per client with an amount, cost name, frequency, day 1 to 28 and a start month, approved once by the new permission Approve recurring fees (code 121), then added nightly as a posted client expense row with no expense and the fee charged. A migration (20270401000000_client_fee_schedules) adds ClientFeeSchedule, links each added row to its schedule, lets such a row's expense be 0, and gives the new permission to the built-in Admin and every role holding Approve client expenses company-wide. A new nightly job, Recurring fees, adds what came due. Archiving a client stops its schedules and tells whoever made them.",
        ar: "الأتعاب المتكررة للعملاء (§٧٫٦١) وفق التصميم المعتمد: جدول لكل عميل بالمبلغ واسم التكلفة والتكرار ويوم من ١ إلى ٢٨ وشهر البداية، يُعتمد مرة واحدة بالصلاحية الجديدة «اعتماد الأتعاب المتكررة» (الرمز ١٢١)، ثم يُضاف ليلًا صفًا مرحّلًا في مصروفات العميل بلا مصروف وبالأتعاب. ويضيف ترحيلٌ جديد جدول الأتعاب المتكررة، ويربط كل صف مضاف بجدوله، ويسمح بأن يكون مصروف هذا الصف صفرًا، ويمنح الصلاحية الجديدة للمدير المدمج ولكل دور يملك «اعتماد مصروفات العملاء» على مستوى الشركة. ومهمة ليلية جديدة «الأتعاب المتكررة» تضيف ما حلّ موعده. وأرشفة العميل توقف جداوله وتُبلغ من أنشأها.",
    },
    {
        on: "2026-12-14",
        prs: [550],
        en: "Excluding someone's work from rating (§7.57), built to the approved mockup: Exclude rating on each person on the rating card, kept as 0 of 0 with no tags, no note and no reason, nothing added to their points, and left out of the appraisal, Home's month, the performance sort and the top 3. A migration (20270328000000_work_rating_excluded) adds WorkRating.excluded and lets the table's checks take 0 points only when excluded.",
        ar: "استبعاد تقييم عمل شخص (§٧٫٥٧) وفق التصميم المعتمد: زر «استبعاد التقييم» لكل شخص في بطاقة التقييم، ويُحفظ ٠ من ٠ دون وسوم أو ملاحظة أو سبب، ولا يُضاف شيء إلى نقاطه، ولا يدخل في تقييم الأداء ولا في شهر الصفحة الرئيسية ولا في ترتيب الأداء ولا في أفضل ثلاثة. ويضيف ترحيلٌ جديد حقلًا للاستبعاد في تقييمات العمل، ويجعل قيود الجدول تقبل ٠ نقاط فقط عند الاستبعاد.",
    },
    {
        on: "2026-12-14",
        prs: [546],
        en: "Individual hand-ins (\u00a77.52) and nested tasks (\u00a77.53) built to the approved mockup (canvas N9tvb9q6XEB2LELjQ19Cuc): the progress card's count, bar and notes; a resubmission round now keeps askedAt and its reason in assigneeHandIns (no migration, JSON only); the resubmission dialog lists already-asked people and names who is asked; Hand in your part where several people share the work; an opened nested task sits on the page colour. No permission change.",
        ar: "التسليم الفردي (§٧٫٥٢) والمهام المرتبطة (§٧٫٥٣) بُنيت وفق التصميم المعتمد: عدد التسليمات وشريطها والملاحظات في بطاقة حالة التسليم؛ وتحفظ جولة إعادة التسليم الآن وقت الطلب وسببه داخل بيانات التسليم دون ترحيل؛ ويعرض مربع طلب إعادة التسليم من سبق أن طُلبت منهم الإعادة ويذكر الأشخاص الذين سيُطلب منهم؛ وتظهر «تسليم الجزء الخاص بك» عند اشتراك أكثر من شخص؛ وتظهر المهمة المفتوحة في صفحة المهام المرتبطة على لون الصفحة. لا تغيير في الصلاحيات.",
    },
    {
        on: "2026-12-14",
        prs: [544],
        en: "Task requests (§7.50) built to the approved mockup: the list is filtered by state, with counts for Waiting for review and Ready to create. A migration (20270326000000_task_request_not_created) adds closedAt, closedById and closeReason, so whoever holds Create tasks for a request can close an approved one as Not created with a reason; a check keeps a closed request without a task.",
        ar: "طلبات المهام (§٧٫٥٠) بُنيت وفق التصميم المعتمد: القائمة تُصفّى حسب الحالة، مع عدد ما ينتظر المراجعة وما هو جاهز للإنشاء. ويضيف ترحيلٌ جديد حقولًا لتاريخ الإغلاق ومن أغلق وسببه، ليتمكن من يملك إنشاء المهام للطلب من إغلاق طلب موافَق عليه دون إنشاء مهمة مع ذكر السبب؛ ويمنع قيدٌ في قاعدة البيانات وجود مهمة لطلب مغلق.",
    },
    {
        on: "2026-12-14",
        prs: [543],
        en: "Client expenses (\u00a77.46) on the Costs page brought into line with the approved mockup (canvas KwRyaaZ6ZfZ7yeWRRX5TAf): totals for pending approval, posted but not on a statement, and on statements issued this year; a status filter; Approve client charge on each pending row; the newest correction and its reason under what it was for; a link to the issued statement by its number. No data or permission change.",
        ar: "مطابقة مصروفات العملاء (§٧٫٤٦) في صفحة التكاليف للتصميم المعتمد: إجماليات لما ينتظر الموافقة، والمُرحّل الذي ليس على كشف بعد، وما على كشوف صدرت هذا العام، وتصفية بالحالة، وزر الموافقة على تحميل العميل في كل صف ينتظر، وآخر تصحيح وسببه تحت البند، ورابط للكشف الصادر برقمه. لا تغيير في البيانات أو الصلاحيات.",
    },
    {
        on: "2026-12-14",
        prs: [545],
        en: "The No connection bar (§7.31) is now a badge in the top bar, as the approved mockup draws it: light red with a crossed-out Wi-Fi icon while offline, green with a Wi-Fi icon for 3 seconds when the connection returns. It covers no page button. While offline, a page's own action buttons and form submit buttons are greyed out and say they need an internet connection. No change to how offline saves are refused or told.",
        ar: "صار شريط «لا يوجد اتصال» (§٧٫٣١) شارة في الشريط العلوي وفق التصميم المعتمد: حمراء فاتحة مع أيقونة Wi-Fi مشطوبة أثناء الانقطاع، وخضراء مع أيقونة Wi-Fi لثلاث ثوانٍ عند عودة الاتصال. لا تغطي أي زر في الصفحة. وأثناء الانقطاع تظهر أزرار الصفحة وأزرار إرسال النماذج باهتة مع عبارة تفيد أنه يلزمها اتصال بالإنترنت. لم يتغيّر رفض الحفظ أثناء الانقطاع ولا رسالته.",
    },
    {
        on: "2026-12-14",
        prs: [536],
        en: "Pay back for task costs (\u00a77.42) brought into line with the approved mockup (canvas KwRyaaZ6ZfZ7yeWRRX5TAf): one row per person with their costs as notes, a hint under each way to pay, custody after paying back in a note that turns to the waiting tone when a balance goes below zero, and a button naming the count and the total. No data or permission change.",
        ar: "مطابقة رد تكاليف المهام (§٧٫٤٢) للتصميم المعتمد: صف لكل شخص وتحته تكاليفه، وسطر تحت كل طريقة للرد، والعهدة بعد الرد في ملاحظة تتحول إلى لون الانتظار إذا نزل رصيد عن الصفر، وزر يذكر العدد والمجموع. لا تغيير في البيانات أو الصلاحيات.",
    },
    {
        on: "2026-12-14",
        prs: [542],
        en: "Individual hand-ins (§7.52), two fixes after reviewing #538: a task transferred by one of its people records only that person's hand-in and waits for the others, instead of going to Pending confirmation as a whole; a transfer by someone not on the task still hands it in as it stands. Edit task shows in the task header beside Request resubmission while a round is open.",
        ar: "التسليم الفردي (§٧٫٥٢)، إصلاحان بعد مراجعة #٥٣٨: المهمة التي ينقلها أحد المكلّفين بها تسجّل تسليمه هو فقط وتنتظر الباقين، بدل أن تنتقل كلها إلى بانتظار التأكيد، ونقلها ممن ليس مكلّفًا بها يسلّمها كما هي كما كان. ويظهر زر تعديل المهمة في رأس الصفحة بجانب طلب إعادة التسليم أثناء جولة مفتوحة.",
    },
    {
        on: "2026-12-14",
        prs: [541],
        en: "Backups (§7.54) keep an encrypted mirror of uploaded files in Google Drive and download only what changed. Each run gets a dated folder under daily; Sundays, the 1st and Force backup also get a full copy, filed under weekly, monthly and the new Manual folder. Restore picks a date and rebuilds the files as they were then. The backup workflow stays off until 22 December.",
        ar: "النسخ الاحتياطي (§٧٫٥٤) يحتفظ بنسخة مشفّرة من الملفات المرفوعة في Google Drive ولا ينزّل إلا ما تغيّر. لكل تشغيل مجلد بتاريخه في daily، ويوم الأحد وأول الشهر وزر النسخ اليدوي يأخذون نسخة كاملة في weekly وmonthly ومجلد يدوي الجديد. والاستعادة تختار تاريخًا وتعيد الملفات كما كانت فيه. يبقى سير عمل النسخ متوقفًا حتى ٢٢ ديسمبر.",
    },
    {
        on: "2026-12-12",
        prs: [539],
        en: "Nested tasks (§7.53) use the original task as the group. Creation uses the existing task permissions, and finishing checks review scope and approvals for every task before saving the finish timestamp.",
        ar: "تجمع المهام المرتبطة (§٧٫٥٣) تحت المهمة الأصلية. ويستخدم الإنشاء صلاحيات المهام الحالية، ويتحقق الإنهاء من نطاق المراجعة واعتماد كل مهمة قبل حفظ وقت الإنهاء.",
    },
    {
        on: "2026-12-12",
        prs: [538],
        en: "Individual hand-ins (§7.52) are kept on the task or obligation occurrence. The existing Return to In progress permissions also allow selected resubmissions and new requests during a round. Existing reviewed items remain reviewed, and standalone deadline extensions leave submission progress intact.",
        ar: "تُحفظ التسليمات الفردية (§٧٫٥٢) لكل مهمة أو نسخة من الالتزام. وتسمح صلاحيات الإعادة الحالية باختيار مَن يعيد التسليم وإضافة طلبات خلال الجولة. وتبقى الأعمال التي روجعت كما هي، ويمدّد إجراء التمديد المستقل الموعد دون تغيير حالة التسليم.",
    },
    {
        on: "2026-12-12",
        prs: [537],
        en: "Return to In progress (§7.37) now appears in the task and obligation review header for Pending confirmation. It uses the existing return permissions, requires extra days after the effective deadline, and records the previous hand-in time in the audit log.",
        ar: "تظهر إعادة العمل إلى قيد التنفيذ (§٧٫٣٧) أعلى صفحة مراجعة المهمة والالتزام في حالة انتظار التأكيد. وتستخدم صلاحيات الإعادة الحالية وتتطلب أيامًا إضافية بعد حلول الموعد النهائي الساري، وتحفظ وقت التسليم السابق في سجل التدقيق.",
    },
    {
        on: "2026-12-11",
        prs: [535],
        en: "Employee appraisal (§7.38) brought into line with the approved mockup, found in the review of the work Codex built: three tiles with bars on an employee's page, unrated work counted per type, recent work with work not rated yet among it, and Home's top 3 numbered with an All employees link to Employees sorted by performance. No data or permission changes.",
        ar: "مطابقة تقييم أداء الموظفين (§٧٫٣٨) للتصميم المعتمد، بعد مراجعة ما بناه Codex: ثلاث بطاقات بأشرطة على صفحة الموظف، وعدّ ما لم يُقيَّم لكل نوع، وأحدث الأعمال ومعها ما لم يُقيَّم بعد، وترقيم الثلاثة الأعلى في الرئيسية مع رابط إلى الموظفين مرتّبين بالأداء. دون تغيير في البيانات أو الصلاحيات.",
    },
    {
        on: "2026-12-11",
        prs: [534],
        en: "Pick a client's responsible accountant (§7.43): clients.pick_accountant (code 120), apart from clients.edit. Its migration gives it to every role and role template holding clients.edit, at that scope, so nobody loses the picker. /api/clients/accountant now asks for it, and returns who's picked and whether the client is archived.",
        ar: "اختيار المحاسب المسؤول عن العميل (§٧٫٤٣): صلاحية clients.pick_accountant (رقم ١٢٠)، مستقلة عن clients.edit. ويعطيها ترحيلها لكل دور وقالب يملك clients.edit، بالنطاق نفسه، فلا يفقد أحد الاختيار. وأصبح /api/clients/accountant يطلبها، ويعيد المحاسب المختار وما إذا كان العميل مؤرشفًا.",
    },
    {
        on: "2026-12-11",
        prs: [507],
        en: "Cash accounts and Hold custody (§7.51): CashAccount, CashAccountRole and CashAccountMovement tables with RLS and live updates, and funding columns on CashAdvanceEntry (20270310000000_cash_accounts). New permissions cash_accounts.use (117), cash_accounts.manage (118) and cash_advances.hold (119, own); 20270322000000_cash_account_permissions gives Hold custody to every role and template, and both cash account ones to each built-in Admin role, for the company. A reversal is refused once the person no longer holds the amount.",
        ar: "الحسابات النقدية وصلاحية حمل العهدة (§٧٫٥١): جداول CashAccount وCashAccountRole وCashAccountMovement مع RLS والتحديث المباشر، وأعمدة مصدر الدفع في CashAdvanceEntry. صلاحيات جديدة: cash_accounts.use (١١٧) وcash_accounts.manage (١١٨) وcash_advances.hold (١١٩، لنفسه)؛ ويعطي ترحيلها صلاحية حمل العهدة لكل دور وقالب، وصلاحيتي الحسابات النقدية لدور المدير المدمج في كل شركة، على مستوى الشركة. ويُرفض عكس التحويل إذا لم يعد الشخص يحمل المبلغ.",
    },
    {
        on: "2026-12-11",
        prs: [506],
        en: "Task requests (§7.50): a TaskRequest table with RLS and live updates, and Task.fees and Task.expectedCost (reference only, 0 for existing tasks, kept on transfer). POST /api/requests now answers 410: General requests are closed to new ones and old ones stay readable. New permissions task_requests.create (115, own) and task_requests.approve (116, team or company), catalogue v29; the migration gives Create to every role and to every role template, and Approve, company-wide, to the built-in Admin role only.",
        ar: "طلبات المهام (§٧٫٥٠): جدول TaskRequest مع RLS والتحديث المباشر، وحقلا Task.fees وTask.expectedCost (للاطلاع فقط، صفر للمهام الموجودة، ويُحتفظ بهما عند التحويل). يرد POST /api/requests الآن بـ٤١٠: أُغلقت الطلبات العامة أمام الجديد وتبقى القديمة متاحة للقراءة. صلاحيتان جديدتان task_requests.create (١١٥، شخصية) وtask_requests.approve (١١٦، للفريق أو للشركة)، والكتالوج v٢٩؛ ويعطي الترحيل «الإنشاء» لكل الأدوار ولكل قوالب الأدوار، و«الاعتماد» على مستوى الشركة لدور المدير المدمج فقط.",
    },
    {
        on: "2026-12-11",
        prs: [505, 531],
        en: "Date picker month and year shortcuts (§7.49): CalendarMonth gets month and year views, bounded by the field's minDate and maxDate, with years from 100 to 9999 paged 41 at a time. Sizes moved into --calendar-width and --calendar-years-max. No data or permission changes.",
        ar: "اختصارات الشهر والسنة في منتقي التاريخ (§٧٫٤٩): أصبح لـCalendarMonth عرضان للشهور والسنوات، تحدّهما minDate وmaxDate للحقل، والسنوات من ١٠٠ إلى ٩٩٩٩ في صفحات من ٤١ سنة. ونُقلت المقاسات إلى --calendar-width و--calendar-years-max. لا تغيير في البيانات ولا الصلاحيات.",
    },
    {
        on: "2026-12-11",
        prs: [530],
        en: "Final settlements take the leaving month's ACTIVE salary adjustments, days valued at the month-end rate as payslips value them, set against the paid payslip and inside the payroll deductions' base (§7.48). Migration 20270320000000_settlement_adjustments adds FinalSettlement.adjustments (JSONB, default [], with a list check) and FinalSettlement.carriedAmount (what the paid payslip had carried as PAYSLIP_CARRY, given back as far as the deductions made it); settlements made before keep none. SalaryService.applyAdjustment now takes the month lock for every source. Ending is refused with SETTLEMENT_ADJUSTMENTS_CHANGED when they change after End contract showed them.",
        ar: "تأخذ التسويات النهائية تعديلات الراتب السارية لشهر المغادرة، وتُقيَّم الأيام بأجر آخر الشهر كما في القسائم، وتُقابَل بالقسيمة المدفوعة وتدخل في وعاء استقطاعات الرواتب (§٧٫٤٨). ويضيف ترحيلٌ العمود FinalSettlement.adjustments ‏(JSONB، الافتراضي []، مع قيد القائمة) والعمود FinalSettlement.carriedAmount لما رحّلته القسيمة المدفوعة دَينًا، ولا شيء للتسويات السابقة. ويأخذ SalaryService.applyAdjustment قفل الشهر لكل مصدر. ويُرفض إنهاء العقد بالرمز SETTLEMENT_ADJUSTMENTS_CHANGED إذا تغيّرت بعد أن عرضها إنهاء العقد.",
    },
    {
        on: "2026-12-11",
        prs: [504, 529],
        en: "Fixed EGP adjustments (§7.47): SalaryAdjustment.unit (DAYS default; EGP only for MANUAL, by a check), SalaryRecord.fixedBonus/fixedDeduction and PayslipLine.adjustmentDays, all additive. Adding or undoing an adjustment takes the month's payroll lock and is refused once approved. renderNotice takes a number formatter; the bell and push show numbers in Arabic digits in Arabic.",
        ar: "التعديلات الثابتة بالجنيه (§٧٫٤٧): SalaryAdjustment.unit (افتراضيًّا DAYS، وEGP لـMANUAL فقط بقيد)، وSalaryRecord.fixedBonus/fixedDeduction وPayslipLine.adjustmentDays، كلها إضافات. إضافة التعديل أو التراجع عنه يأخذ قفل رواتب الشهر ويُرفض بعد الاعتماد. يأخذ renderNotice منسّقًا للأرقام، فيعرض الجرس والإشعار على الهاتف الأرقام بالأرقام العربية في العربية.",
    },
    {
        on: "2026-12-11",
        prs: [503, 528],
        en: "Client expenses (§7.46): ClientExpense and IssuedClientStatement tables with RLS, Company.clientExpenseCorrections (off by default), and issued statements keeping their receipts and logo from cleanup. New permissions client_expenses.record (113) and client_expenses.approve (114), company-wide, catalogue v28; the migration gives Record to roles with Set charges or Add own expenses plus company-wide View clients, and Approve to roles with company-wide Approve expenses and View charges. CORRECT_CLIENT_EXPENSE audit entries are never pruned.",
        ar: "مصروفات العملاء (§٧٫٤٦): جدولا ClientExpense وIssuedClientStatement مع RLS، وCompany.clientExpenseCorrections (موقوف افتراضيًّا)، وتحتفظ كشوف الحساب الصادرة بإيصالاتها وشعارها من التنظيف. صلاحيتان جديدتان client_expenses.record (١١٣) وclient_expenses.approve (١١٤) على مستوى الشركة، والكتالوج v٢٨؛ ويعطي الترحيل «التسجيل» للأدوار التي لديها «تحديد الرسوم» أو «إضافة المصروفات الخاصة» مع «عرض العملاء» للشركة كلها، و«الاعتماد» للأدوار التي لديها «اعتماد المصروفات» و«عرض الرسوم» للشركة كلها. لا تُحذف أبدًا سجلات تدقيق CORRECT_CLIENT_EXPENSE.",
    },
    {
        on: "2026-12-11",
        prs: [502, 527],
        en: "Record expiry on Home (§7.45): RecordService.expiryAlertCounts and the Records filters expiry=alert-soon / alert-expired share one raw query by each company's own calendar day, across all companies for the Super Admin. Soon = from the reminder day (expiry day if none) to the expiry day; archived clients left out. Gated by View records. No migration.",
        ar: "انتهاء السجلات في الرئيسية (§٧٫٤٥): يتشارك RecordService.expiryAlertCounts وفلترا السجلات expiry=alert-soon / alert-expired استعلامًا واحدًا بيوم كل شركة في تقويمها، وعبر كل الشركات للمسؤول العام. «قريبًا» من يوم التذكير (أو يوم الانتهاء إن لم يكن) حتى يوم الانتهاء، ويُستثنى العملاء المؤرشفون. بصلاحية «عرض السجلات». لا ترحيل.",
    },
    {
        on: "2026-12-11",
        prs: [501, 526],
        en: "Reimbursement methods (§7.42): Company.reimbursementMethods (ExpensePayWay[], empty = manual with every eligible way), Expense/TaskCost.automaticPaymentFailure, and TaskCost.payableAt, filled for costs already payable so they're never paid automatically. One method other than cash pays new task costs on review. Only CASH, CUSTODY and PAYSLIP are read from the column.",
        ar: "طرق الردّ (§٧٫٤٢): Company.reimbursementMethods (ExpensePayWay[]، والفارغ يعني يدويًّا بكل الطرق المتاحة)، وExpense/TaskCost.automaticPaymentFailure، وTaskCost.payableAt المملوء للتكاليف المستحقة من قبل فلا تُردّ آليًّا أبدًا. طريقة واحدة غير النقد تردّ تكاليف المهام الجديدة عند المراجعة. لا يُقرأ من العمود إلا CASH وCUSTODY وPAYSLIP.",
    },
    {
        on: "2026-12-11",
        prs: [525],
        en: "Final settlement month fix: the preview took its month from the instant after the last working day, so a month's last day settled the month after, earning nothing and recovering no debt (the net it caps recovery at was 0). previewSettlement, SettlementService.preview and EmploymentService.previewSettlement now read the last working day's month. No migration.",
        ar: "تصحيح شهر التسوية النهائية: كانت المعاينة تأخذ شهرها من اللحظة التالية لآخر يوم عمل، فكان آخر يوم في الشهر يُسوّى على الشهر التالي، فلا يُستحق شيء ولا يُسترد دين (إذ يُحدّ الاسترداد بالصافي وكان ٠). أصبحت previewSettlement وSettlementService.preview وEmploymentService.previewSettlement تقرأ شهر آخر يوم عمل. لا ترحيل لقاعدة البيانات.",
    },
    {
        on: "2026-12-11",
        prs: [500],
        en: "Employee costs paid back one by one (§7.42): Expense.taskCostId, unique and optional, links a pay-back to its task cost, with a live costs signal on insert and update. Cash and custody receipts cover only the costs they name; a payslip one is marked paid with its payroll. Whole-share payment controls are refused once a cost was paid back or queued (TASK_COST_PAYMENT_RECORDED), and so is Return to In progress. My costs' still-to-be-paid-back total leaves out a cost paid back on its own. One additive migration.",
        ar: "ردّ تكاليف الموظفين واحدةً واحدة (§٧٫٤٢): Expense.taskCostId، فريد واختياري، يربط الردّ بتكلفة مهمته، مع إشارة تحديث حيّة للتكاليف عند الإضافة والتعديل. إيصالات النقد والعهدة تغطي التكاليف المسمّاة فيها وحدها، وما في قسيمة الراتب يُعلَّم مدفوعًا مع مسيرها. وتُرفض أدوات دفع الحصة كاملة بعد ردّ تكلفة أو إدراجها (TASK_COST_PAYMENT_RECORDED)، وكذلك الإعادة إلى قيد التنفيذ. ومجموع «لم يُرد بعد» في تكاليفي يستثني ما رُدّ على حدة. ترحيل واحد إضافي.",
    },
    {
        on: "2026-12-10",
        prs: [523],
        en: "Custody for a task or a client (§7.42) is a company switch of its own, Company.cashAdvancesForPurposes, off for every company (production had none held for one). Off, Give custody hides For and the server refuses one for a task or a client (CASH_ADVANCE_FOR_OFF), read with the company held. It goes off only while nobody holds any for one (CASH_ADVANCES_PURPOSE_HELD), the company locked as for custody's own switch, and each change is in the company's audit log. One additive migration.",
        ar: "العهدة لمهمة أو لعميل (§٧٫٤٢) مفتاح شركة مستقل Company.cashAdvancesForPurposes، موقوف لكل الشركات (ولم يكن في الإنتاج شيء منها قائمًا). وهو موقوف تُخفى «لأجل» في إعطاء العهدة ويرفض الخادم العهدة لمهمة أو لعميل (CASH_ADVANCE_FOR_OFF)، ويُقرأ والشركة محجوزة. ولا يُوقف إلا ما دام لا أحد لديه شيء منها (CASH_ADVANCES_PURPOSE_HELD)، والشركة مقفلة كما في مفتاح العهدة نفسه، وكل تغيير في سجل الشركة. ترحيل واحد إضافي.",
    },
    {
        on: "2026-12-10",
        prs: [499],
        en: "Custody below zero (§7.42): Pay back can take running custody below zero against the balance it showed, refused as changed otherwise. New entry kind SETTLED, for cash paid toward it, idempotent on its id, with a check that it's positive and linked to nothing. Ending a contract with Payroll pays what's owed (the whole balance below zero) as its own line, custodyOwedAmount, and records it as SETTLED. Migrations add the kind, the check and the column; no data changes.",
        ar: "العهدة دون الصفر (§٧٫٤٢): يمكن لردّ المصروف أن يُنزل العهدة الجارية دون الصفر مقابل الرصيد المعروض، ويُرفض إن تغيّر. نوع قيد جديد SETTLED لما يُدفع منها نقدًا، لا يتكرر بمعرّفه، مع شرط أن يكون موجبًا وغير مرتبط بشيء. إنهاء العقد مع الرواتب يدفع المستحق (كامل الرصيد دون الصفر) في سطر خاص custodyOwedAmount ويسجّله SETTLED. الترحيلات تضيف النوع والشرط والعمود، دون تغيير في البيانات.",
    },
    {
        on: "2026-12-10",
        prs: [498, 521],
        en: "Attendance policy versions (§7.41): saving from a date replaces the version on that date and deletes every later one, under the company row lock payroll approval takes, refused if any day from that date is in an approved or paid month. The audit log keeps each removed version's rules and the before and after rules. No migration.",
        ar: "نسخ سياسة الحضور (§٧٫٤١): الحفظ من تاريخ يستبدل نسخة ذلك التاريخ ويحذف كل نسخة بعده، تحت قفل صف الشركة الذي يأخذه اعتماد الرواتب، ويُرفض إن وقع أي يوم من ذلك التاريخ في شهر معتمد أو مدفوع. يحتفظ سجل التدقيق بقواعد كل نسخة محذوفة وبالقواعد قبل التغيير وبعده. لا ترحيل.",
    },
    {
        on: "2026-12-10",
        prs: [497, 519],
        en: "My costs' Task costs tab (§7.40): two cards above the list, what's still to be paid back across every page, net of custody and shares already paid, and what was recorded this month in the company's calendar. The totals use the list's own paid rule. No migration.",
        ar: "تبويب تكاليف المهام في «تكاليفي» (§٧٫٤٠): بطاقتان أعلى القائمة، ما لم يُرد بعد عبر كل الصفحات بعد خصم العهدة والحصص المدفوعة، وما سُجّل هذا الشهر بتقويم الشركة. تتبع الإجماليات قاعدة الدفع نفسها في القائمة. لا ترحيل.",
    },
    {
        on: "2026-12-10",
        prs: [496, 518],
        en: "Return to In progress (§7.37): new permissions tasks.revert and obligations.revert, team or company scope, catalogue version 27. No migration: no role is given them until a company ticks them. Past the deadline, Completed or Awaiting rating work needs a new deadline; other statuses are refused.",
        ar: "الإعادة إلى قيد التنفيذ (§٧٫٣٧): صلاحيتان جديدتان tasks.revert وobligations.revert على مستوى الفريق أو الشركة، والإصدار ٢٧ من قائمة الصلاحيات. لا ترحيل: لا يحصل عليهما أي دور حتى تختارهما الشركة. بعد الموعد النهائي يلزم موعد جديد للعمل المكتمل أو بانتظار التقييم، وتُرفض الحالات الأخرى.",
    },
    {
        on: "2026-12-10",
        prs: [517],
        en: "A task's hand-in note goes up to 10,000 characters, from 500, on the form and in the submit route. No database change: the note is kept in the task's comments.",
        ar: "ملاحظة تسليم المهمة حتى ١٠٬٠٠٠ حرف بدلًا من ٥٠٠، في النموذج ومسار التسليم. لا تغيير في قاعدة البيانات: تُحفظ الملاحظة في تعليقات المهمة.",
    },
    {
        on: "2026-12-10",
        prs: [495, 515],
        en: "Optional ratings (§7.36): migration adds Company.taskRatingOptional and obligationRatingOptional, off for every company, plus Task.ratingOptional, completedUnratedAt on tasks and obligations, and WorkRating.workCompletedAt. Turning a switch on completes work waiting for a rating at once.",
        ar: "التقييم الاختياري (§٧٫٣٦): يضيف الترحيل مفتاحَي الشركة taskRatingOptional وobligationRatingOptional، مغلقين لكل الشركات، مع Task.ratingOptional وcompletedUnratedAt للمهام والالتزامات وWorkRating.workCompletedAt. تشغيل المفتاح يُكمل فورًا الأعمال التي تنتظر التقييم.",
    },
    {
        on: "2026-12-10",
        prs: [494, 514],
        en: "Employee appraisal (§7.38): two company switches, Employee appraisal and Show top performers to everyone (owners and the Super Admin only), both off. New permission employees.view_appraisal, catalogue version 26, given by the migration at the wider of Rate tasks and Rate obligations: 3 roles in production.",
        ar: "تقييم أداء الموظفين (§٧٫٣٨): مفتاحان للشركة، تقييم الأداء وإظهار الأعلى أداءً للجميع (للملاك والمسؤول العام فقط)، وكلاهما مغلق. صلاحية جديدة employees.view_appraisal والإصدار ٢٦ من قائمة الصلاحيات، منحها الترحيل بالمستوى الأوسع من تقييم المهام وتقييم الالتزامات: ٣ أدوار في الإنتاج.",
    },
    {
        on: "2026-12-10",
        prs: [490, 511],
        en: "Editing an obligation's details (§7.32): new permission obligations.edit_details, catalogue version 25, copied by the migration from each role's Edit obligations at the same scope.",
        ar: "تعديل تفاصيل الالتزام (§٧٫٣٢): صلاحية جديدة obligations.edit_details والإصدار ٢٥ من قائمة الصلاحيات، نسخها الترحيل من صلاحية تعديل الالتزامات لكل دور بالمستوى نفسه.",
    },
    {
        on: "2026-12-10",
        prs: [491],
        en: "Payroll deductions (§7.12): optional monthly tax brackets and insured wage limits on the company's Payroll deductions card, one new nullable JSON column. Flat calculations stay until a company sets them; approved payroll keeps its stored rules.",
        ar: "استقطاعات الرواتب (§٧٫١٢): شرائح ضريبية شهرية وحدود أجر تأميني اختيارية في بطاقة استقطاعات الرواتب للشركة، بعمود JSON جديد يقبل الفراغ. يبقى الحساب الثابت حتى تضبطها الشركة، ويحتفظ الراتب المعتمد بقواعده المحفوظة.",
    },
    {
        on: "2026-12-10",
        prs: [492, 512, 493, 513],
        en: "Expenses (§7.25, 25b-3 and 25c): Expense.finalSettlementId and a SETTLEMENT pay way, so approved expenses are paid on a final settlement, which waits for pending expenses. The Expenses statement leaves rejected expenses out of its totals.",
        ar: "المصروفات (§٧٫٢٥): Expense.finalSettlementId وطريقة سداد SETTLEMENT، فتُسدَّد المصروفات المعتمدة ضمن التسوية النهائية التي تنتظر المصروفات المعلّقة. ويستبعد كشف المصروفات المرفوضة من إجمالياته.",
    },
    {
        on: "2026-12-10",
        prs: [487, 509],
        en: "Task check-ins and payroll (24b): approving payroll and a final settlement wait for check-ins still being reviewed that could move a day's first or last scan. New index on tasks with a location sent as attendance; marking a location by hand is audited.",
        ar: "مواقع المهام والرواتب (٢٤ب): ينتظر اعتماد الرواتب والتسوية النهائية مراجعة المواقع التي قد تغيّر أول أو آخر بصمة في اليوم. فهرس جديد للمهام التي أُرسل منها موقع حضور، ويُسجَّل تقييم الموقع يدويًا في سجل التدقيق.",
    },
    {
        on: "2026-12-10",
        prs: [488, 489, 510],
        en: "Sessions and connection (§7.30, §7.31): an expired dashboard session goes back to sign-in; offline, changes are stopped before they leave the browser, with one error per failed save.",
        ar: "الجلسات والاتصال (§٧٫٣٠، §٧٫٣١): تعود الجلسة المنتهية إلى تسجيل الدخول، وعند انقطاع الاتصال تُوقف التغييرات قبل إرسالها مع رسالة خطأ واحدة لكل حفظ فاشل.",
    },
    {
        on: "2026-12-10",
        prs: [516],
        en: "What's new caught up from 1 December; each PR now adds its own entry.",
        ar: "اكتمل «ما الجديد» منذ ١ ديسمبر، وتضيف كل طلبات الدمج سطرها من الآن.",
    },
    {
        on: "2026-12-05",
        prs: [484],
        en: "Task check-ins as attendance (24a): company switch Task check-ins on the Attendance settings, off for every company. New punch source and a link from a punch to its task; approved or paid months are never changed.",
        ar: "مواقع المهام كحضور (٢٤أ): مفتاح للشركة في إعدادات الحضور، مغلق لكل الشركات. مصدر بصمة جديد وربط البصمة بمهمتها، ولا تتغير الشهور المعتمدة أو المدفوعة.",
    },
    {
        on: "2026-12-05",
        prs: [482, 483],
        en: "Reminders a day before an obligation's deadline, with a remindedAt column so each is sent once; the bell's dates in Arabic digits.",
        ar: "تذكير قبل موعد الالتزام بيوم، مع عمود remindedAt ليُرسل مرة واحدة، وتواريخ الجرس بالأرقام العربية.",
    },
    {
        on: "2026-12-04",
        prs: [477, 478, 479, 480, 481],
        en: "Deadlines (§7.34): extending a task's or an obligation's deadline, with the extend permissions given by the migration at Move along's scope; asking for more time; a handedInAt column and Handed in late.",
        ar: "المواعيد النهائية (§٧٫٣٤): تمديد موعد المهمة أو الالتزام، مع صلاحيات التمديد التي منحها الترحيل بمستوى صلاحية النقل، وطلب وقت إضافي، وعمود handedInAt وحالة سُلِّم متأخرًا.",
    },
    {
        on: "2026-12-04",
        prs: [472, 473, 474, 475, 476],
        en: "Obligations: notifications open the page, the audit log keeps what changed, comments and history on the page, and a daily series that fell behind catches up overnight.",
        ar: "الالتزامات: الإشعارات تفتح الصفحة، وسجل التدقيق يحفظ ما تغيّر، والتعليقات والسجل في الصفحة، والسلسلة اليومية المتأخرة تُستكمل ليلًا.",
    },
    {
        on: "2026-12-03",
        prs: [466, 467, 468, 469, 470, 471],
        en: "Obligations and errors: repeats made at the deadline, the server's refusals in the page's language, the list drawn live, Move obligations along as its own permission (given by the migration at Edit's scope), and a rejection reason with 3 new columns.",
        ar: "الالتزامات والأخطاء: التكرار عند الموعد النهائي، ورسائل رفض الخادم بلغة الصفحة، وتحديث القائمة مباشرة، وصلاحية مستقلة لنقل الالتزامات (منحها الترحيل بمستوى التعديل)، وسبب الرفض مع ٣ أعمدة جديدة.",
    },
    {
        on: "2026-12-01",
        prs: [465],
        en: "Expenses paid back on the next payslip (25b-2).",
        ar: "سداد المصروفات ضمن كشف الراتب التالي (٢٥ب-٢).",
    },
    {
        on: "2026-11-30",
        prs: [460, 461, 462, 463, 464],
        en: "Expenses (25a, 25b-1) with their own table and permissions; the version label with the Release table, and the Show what's new switch in System settings; task costs up to 10,000,000 at once.",
        ar: "المصروفات (٢٥أ، ٢٥ب-١) بجدولها وصلاحياتها، وعلامة الإصدار مع جدول Release، ومفتاح إظهار «ما الجديد» في إعدادات النظام، وتكاليف المهام حتى ١٠٬٠٠٠٬٠٠٠ دفعة واحدة.",
    },
]
