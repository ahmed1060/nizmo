/**
 * What's new for everyone (LATER_CHANGES_PLAN.md §7.27, §7.44; DESIGN.md
 * §5.5), shown when the version label is clicked, newest first. One entry
 * for each change people can see, in plain words in English and Arabic,
 * added with the change itself. Fixes nobody notices aren't listed, and
 * nothing here speaks of companies, switches a company turns on, or how
 * Nizmo keeps companies apart: that goes in the Super Admin's entries
 * (lib/whats-new-admin.ts). The day is when it went live, "2026-11-30".
 */
export type WhatsNewItem = { on: string; en: string; ar: string }

export const WHATS_NEW: WhatsNewItem[] = [
    {
        on: "2027-01-02",
        en: "Whoever adds or edits obligations now has a Renewals register, opened by a button on Obligations. It lists everything that repeats, with its deadline now and when it renews next, and whoever edits them can change the next date, for that one alone or from then on, or stop it renewing for good. Several can be changed or stopped at once, and filters by employee and client help find them. Nothing already made changes or is deleted.",
        ar: "أصبح لدى من يضيف الالتزامات أو يعدّلها سجل للتجديدات، يُفتح من زر في صفحة الالتزامات. يعرض كل ما يتكرر، وموعده الحالي، وموعد تجديده القادم. ويمكن لمن يعدّل الالتزامات تغيير الموعد القادم، لمرة واحدة أو لما بعده أيضًا، أو إيقاف التجديد نهائيًا. ويمكن تغيير عدة التزامات أو إيقافها معًا، مع فلاتر بالموظف والعميل. ولا يتغير أو يُحذف شيء مما أُنشئ من قبل.",
    },
    {
        on: "2027-01-02",
        en: "A monthly obligation due on the 30th or 31st now goes back to its day after February. One due on January 30 comes on February 28, then on March 30, where it used to stay on the 28th.",
        ar: "أصبح الالتزام الشهري الذي يحين يوم ٣٠ أو ٣١ يعود إلى يومه بعد فبراير. فالالتزام المستحق في ٣٠ يناير يأتي في ٢٨ فبراير ثم في ٣٠ مارس، بعد أن كان يبقى على يوم ٢٨.",
    },
    {
        on: "2027-01-02",
        en: "On an iPhone or iPad with Nizmo on its home screen, a file such as an Excel sheet or a PDF no longer leaves you stuck on it. It opens the phone's own menu, where you pick an app to open it in or save it, and closing that brings you back to the page you were on. While the file is prepared, a small window shows its page being written, and one that takes long has an Open the file button.",
        ar: "على iPhone أو iPad مضاف Nizmo إلى شاشته الرئيسية، لم يعد فتح ملف مثل Excel أو PDF يوقفك عنده دون رجوع. تظهر قائمة الهاتف نفسه لاختيار تطبيق يفتحه أو لحفظه، وعند إغلاقها تعود إلى الصفحة التي كنت فيها. وأثناء تجهيز الملف تظهر نافذة صغيرة تُكتب فيها صفحته، وإن تأخر ظهر فيها زر «فتح الملف».",
    },
    {
        on: "2027-01-02",
        en: "Where employees can see their payslips, a notification now says when yours is ready, and opens it. If the month is corrected and approved again, only those whose payslip changed are notified. The amount is never in the notification, and it can be turned off for your devices in Notification settings.",
        ar: "حين تكون القسائم ظاهرة للموظفين، أصبح تنبيه يصل إليك عند جاهزية قسيمة راتبك، ويفتحها عند الضغط عليه. وإذا صُحّح الشهر واعتُمد مرة أخرى، يصل التنبيه فقط إلى من تغيّرت قسيمته. ولا يظهر المبلغ في التنبيه، ويمكن إيقافه على أجهزتك من إعدادات التنبيهات.",
    },
    {
        on: "2027-01-01",
        en: "A month's payroll is now approved only once everything in it is decided, and approving no longer rejects anything by itself. Its window lists what's left, such as overtime, leave, missing punches, unreviewed lateness and absence, and expenses paid on a payslip, and each opens where it's decided. In Attendance's Exceptions, Deduct all per policy takes every late arrival, early leave and absence nobody reviewed at once, and any of them can still be undone.",
        ar: "أصبح اعتماد رواتب الشهر ممكنًا فقط بعد البتّ في كل ما يخصه، ولم يعد الاعتماد يرفض شيئًا تلقائيًا. وتعرض نافذته ما تبقّى، مثل العمل الإضافي والإجازات والبصمات الناقصة والتأخير والغياب دون مراجعة والمصروفات التي تُصرف مع الراتب، ويفتح كل منها مكان البتّ فيه. وفي الاستثناءات بصفحة الحضور، يخصم زر «خصم الكل حسب السياسة» كل تأخير وانصراف مبكر وغياب لم تتم مراجعته دفعة واحدة، ويمكن التراجع عن أي منها.",
    },
    {
        on: "2027-01-01",
        en: "An expense paid back on a payslip now goes to the month it was spent in, whenever it was added or approved. If that month's payroll is already approved, it goes to the next one still open.",
        ar: "أصبح المصروف الذي يُصرف مع الراتب يُضاف إلى الشهر الذي دُفع فيه، أيًا كان وقت إضافته أو الموافقة عليه. وإذا كانت رواتب ذلك الشهر قد اعتُمدت، يُضاف إلى أول شهر لم يُعتمد بعد.",
    },
    {
        on: "2027-01-01",
        en: "A month's payroll now downloads as an Excel file, in the language the page is in. Its total adds up earnings, deductions, net and what's carried as debt, each under its own column. A second sheet lists each person's deductions one by one, with a subtotal.",
        ar: "أصبح كشف رواتب الشهر يُنزَّل كملف Excel بلغة الصفحة. ويجمع سطر الإجمالي المستحقات والخصومات والصافي والمرحّل كدين، كلٌّ تحت عموده. وتعرض ورقة ثانية خصومات كل موظف بالتفصيل، ثم إجماليها الفرعي.",
    },
    {
        on: "2027-01-01",
        en: "On the Dashboard, each number in Attendance today now opens the names behind it: who came and when, who is on leave or a mission, and who hasn't been recorded yet. Your punch today opens that day's punches, your day off credit and your bonuses and deductions open your history, and what waits for your decision opens only what you decide.",
        ar: "في لوحة التحكم، أصبح كل رقم في «الحضور اليوم» يفتح الأسماء التي وراءه: من حضر ومتى، ومن في إجازة أو مأمورية، ومن لم يسجّل بعد. وتفتح «بصمتك اليوم» بصمات ذلك اليوم، ويفتح رصيد إجازاتك ومكافآتك وخصوماتك سجلك، ويفتح ما ينتظر قرارك ما تقرره أنت فقط.",
    },
    {
        on: "2026-12-31",
        en: "In the client's area, the bell now says when the tax position was updated, and opens it. Several updates in one day are one notification.",
        ar: "في بوابة العملاء، أصبح الجرس يعرض تنبيهًا عند تحديث الموقف الضريبي، ويفتح الموقف عند الضغط عليه. وإذا تكرر التحديث في اليوم نفسه، يبقى تنبيهًا واحدًا.",
    },
    {
        on: "2026-12-31",
        en: "While you have an open task or obligation for a client, you now see that client and its records, even if you weren't added to it. What you can open and change there is what your role allows. Its records' expiry reminders reach you too. Once that work is approved or rejected, or given to someone else, only the client's name on it stays.",
        ar: "أصبح يظهر لك العميل وسجلاته ما دام لديك مهمة مفتوحة أو التزام مفتوح له، حتى إن لم تكن مضافًا إليه. ويبقى ما يمكنك فتحه وتعديله بحسب دورك، وتصلك تنبيهات انتهاء سجلاته أيضًا. وبعد قبول هذا العمل أو رفضه أو نقله إلى غيرك، يبقى اسم العميل فقط ظاهرًا عليه.",
    },
    {
        on: "2026-12-31",
        en: "An absent day can now be turned into leave from Attendance's Exceptions, for someone who was on leave and didn't record it: pick the type, and whether its days come out of the leave balance or the salary. If they've already asked for leave on that day, their request is approved from there. The balance is that of the year the day is in. It's for whoever both corrects attendance and approves leave, and it can be undone until the month's payroll is approved.",
        ar: "أصبح من الممكن تحويل يوم الغياب إلى إجازة من الاستثناءات في صفحة الحضور، لمن كان في إجازة ولم يسجّلها: يُختار نوعها، وخصم أيامها من رصيد الإجازات أو من الراتب. وإذا كان للموظف طلب إجازة في ذلك اليوم، تتم الموافقة عليه من المكان نفسه. والرصيد هو رصيد السنة التي يقع فيها اليوم. ويظهر ذلك لمن يصحّح الحضور ويوافق على الإجازات معًا، ويمكن التراجع عنه حتى اعتماد راتب الشهر.",
    },
    {
        on: "2026-12-31",
        en: "While a month's payroll is a draft, the Payroll page now warns of anyone whose salary advance installments and other debts together take more of their pay than the limit set for debts, and shows how much over. An installment can be moved to a later month from there. The month can still be approved as it is.",
        ar: "أثناء كون رواتب الشهر مسودة، أصبحت صفحة كشف الرواتب تنبّه إلى من تأخذ أقساط سلفته وديونه الأخرى معًا من راتبه أكثر من الحد المحدد للديون، وتوضح مقدار الزيادة. ويمكن نقل القسط إلى شهر لاحق من المكان نفسه. ويبقى اعتماد الشهر كما هو ممكنًا.",
    },
    {
        on: "2026-12-31",
        en: "Attendance's Exceptions can now be filtered by employee, as Days and Punches can. Every list there, and the number beside its name, is then that employee's alone, what's already decided included.",
        ar: "أصبح من الممكن تصفية الاستثناءات في صفحة الحضور حسب الموظف، كما في الأيام والبصمات. وتعرض كل قوائمها عندئذ، والعدد بجوار اسم كل منها، ما يخص هذا الموظف وحده، ومنه ما تم البت فيه.",
    },
    {
        on: "2026-12-31",
        en: "Part of a day's overtime can now be approved, such as one hour of two, from Attendance's Exceptions and from Requests: the rest isn't paid. Whoever worked it sees how much was approved, and why where a reason was given.",
        ar: "أصبح من الممكن اعتماد جزء من العمل الإضافي في يوم، مثل ساعة من ساعتين، من الاستثناءات في صفحة الحضور ومن صفحة الطلبات، ولا يُدفع الباقي. ويظهر للموظف القدر المعتمد، والسبب إن ذُكر.",
    },
    {
        on: "2026-12-31",
        en: "You now see the clients you're responsible for or were added to, and their records, unless your role has See all clients. A task for another client still shows its name. A client's page says who's responsible for it: the accountant, and any other employees, who can be added and removed there. The Clients page names them in a column, and whoever sees every client can list the ones with no responsible accountant. A record's expiry reminder now reaches everyone who sees its client, and not only whoever added it.",
        ar: "أصبح يظهر لك العملاء المسؤول عنهم أو المضاف إليهم فقط، وسجلاتهم، ما لم يكن في دورك «عرض جميع العملاء». والمهمة الخاصة بعميل آخر يبقى اسمه ظاهرًا عليها. وتوضح صفحة العميل المسؤولين عنه: المحاسب، وأي موظفين آخرين، وتمكن إضافتهم وإزالتهم منها. وتعرض صفحة العملاء أسماءهم في عمود، ولمن يظهر له كل العملاء تصفية لمن ليس لهم محاسب مسؤول. وأصبح تذكير انتهاء السجل يصل إلى كل من يظهر له العميل، لا إلى من أضاف السجل فقط.",
    },
    {
        on: "2026-12-31",
        en: "Tasks and Obligations now have an Archive, with a button beside the one that adds new work. Work moves there once it's completed and rated, or rejected, so the list keeps only what still needs something. A group of tasks moves together, after it's finished. If what you search for is in the archive, the page says so, with a button to it.",
        ar: "أصبح للمهام والالتزامات أرشيف، بزر بجوار زر الإضافة. ينتقل إليه العمل بعد اكتماله وتقييمه، أو عند رفضه، فلا يبقى في القائمة إلا ما يحتاج إلى إجراء. وتنتقل مجموعة المهام معًا بعد إنهائها. وإذا كان ما تبحث عنه في الأرشيف، توضح الصفحة ذلك مع زر للوصول إليه.",
    },
    {
        on: "2026-12-31",
        en: "Completed now counts only work that has been rated, on the Dashboard, in the lists and in the reports. Work that's finished and not rated yet is under Awaiting rating, older work included, and can be rated from its page.",
        ar: "أصبحت «مكتملة» تشمل الأعمال التي تم تقييمها فقط، في لوحة التحكم والقوائم والتقارير. أما الأعمال المنتهية التي لم تُقيّم بعد، ومنها القديمة، فتظهر ضمن «بانتظار التقييم»، ويمكن تقييمها من صفحتها.",
    },
    {
        on: "2026-12-31",
        en: "A client's page now shows its latest 5 records, and each section opens on a page of its own, with search and a filter by expiry. A section holds either documents, each with at least one file, or text records, such as notes, with none. You choose which as you add the section, and can change it until its first record. The sections you have hold documents.",
        ar: "أصبحت صفحة العميل تعرض آخر ٥ سجلات، ويُفتح كل قسم في صفحة خاصة به، مع بحث وتصفية حسب الانتهاء. والقسم إما للمستندات، ولكل سجل فيه ملف واحد على الأقل، أو للسجلات النصية، مثل الملاحظات، دون ملفات. ويُختار النوع عند إضافة القسم، ويمكن تغييره حتى إضافة أول سجل. والأقسام الموجودة الآن للمستندات.",
    },
    {
        on: "2026-12-31",
        en: "Leave credit by year, on the Employees page, shows what every employee had in each year that ended, what was taken and what was left. Whoever may adjust leave balances can carry days left into the new year from there, for one employee or several at once, and undo it. Nothing is carried over by itself.",
        ar: "تعرض «أرصدة الإجازات» في صفحة الموظفين رصيد كل موظف في كل سنة انتهت، وما خُصم منه وما تبقى. ويمكن لمن له تعديل أرصدة الإجازات ترحيل الأيام المتبقية إلى السنة الجديدة، لموظف واحد أو لعدة موظفين معًا، والتراجع عن ذلك. ولا يُرحَّل شيء تلقائيًا.",
    },
    {
        on: "2026-12-31",
        en: "Each day off now comes out of the credit of the year it falls in. Days in January approved before the new year are taken from the new year's credit, and the year that ended keeps its own. Time off over the new year is listed under both years, with each year's days.",
        ar: "أصبح كل يوم إجازة يُخصم من رصيد السنة التي يقع فيها. فأيام يناير المعتمدة قبل بداية السنة الجديدة تُخصم من رصيدها، وتحتفظ السنة المنتهية برصيدها كما هو. وتظهر الإجازة الممتدة بين سنتين تحت السنتين، ومع كل سنة أيامها.",
    },
    {
        on: "2026-12-31",
        en: "Give custody now shows what it comes to right under the amount, as you type it. A balance below zero is shown as the amount still owed to that person, in place of a number with a minus. Given for a task or a client, it says how much is held for that task or client alone.",
        ar: "أصبحت نافذة صرف العهدة تعرض النتيجة أسفل المبلغ مباشرةً أثناء كتابته. ويظهر الرصيد الأقل من الصفر على أنه المبلغ المستحق لصاحب العهدة، بدلًا من رقم بعلامة سالب. وعند صرفها لمهمة أو لعميل، يظهر المبلغ على أنه المخصّص لهذه المهمة أو لهذا العميل وحده.",
    },
    {
        on: "2026-12-31",
        en: "On a phone, the side menu now follows your finger: swipe from anywhere in the first third of the screen, on the menu's side, and it opens. Swipe it back to close it. A wide table or a row of tabs still scrolls under your finger as before.",
        ar: "على الهاتف، أصبحت القائمة الجانبية تتحرك مع إصبعك: اسحب من أي مكان في الثلث الأول من الشاشة من جهة القائمة لتفتح، واسحبها في الاتجاه العكسي لتغلق. وتبقى الجداول العريضة وصفوف التبويبات تتحرك تحت إصبعك كما كانت.",
    },
    {
        on: "2026-12-31",
        en: "Nizmo added to a phone's home screen now fills the screen in one colour, from the clock to the bottom edge. On a computer, the side menu has round corners and stands a little off the window's edges.",
        ar: "أصبح Nizmo المضاف إلى الشاشة الرئيسية للهاتف يملأ الشاشة بلون واحد، من الساعة حتى الحافة السفلية. وعلى الكمبيوتر، أصبحت القائمة الجانبية بحواف دائرية وتبتعد قليلًا عن حواف النافذة.",
    },
    {
        on: "2026-12-31",
        en: "Custody can be given to someone whose balance is below zero, even if it stays below zero after it. Given from a cash account by mistake, it can now be reversed too, and their balance goes back to what it was.",
        ar: "يمكن إعطاء العهدة لمن رصيده أقل من الصفر، حتى إن بقي أقل من الصفر بعدها. وإذا أُعطيت بالخطأ من حساب نقدي، أصبح من الممكن عكس التحويل أيضًا، ويعود الرصيد كما كان.",
    },
    {
        on: "2026-12-31",
        en: "The Dashboard, and the first page of the client's area, now offer to install the site on your device: with a button on Android and computers, and with the steps on an iPhone. Not now moves the offer to the bell, and Installed ends it on that browser.",
        ar: "أصبحت لوحة التحكم، والصفحة الأولى في بوابة العملاء، تعرضان تثبيت الموقع على جهازك: بزر على Android والكمبيوتر، وبالخطوات على iPhone. وينقل «ليس الآن» العرض إلى الجرس، وينهيه «تم التثبيت» في ذلك المتصفح.",
    },
    {
        on: "2026-12-31",
        en: "Added to a phone's home screen, or installed on a computer, after you sign in, the site now has the name and logo at the top of your side menu, or the office's in the client's area. On a phone, a line on the sign-in page says to sign in first. An iPhone keeps the icon it has until it's removed and added again.",
        ar: "عند إضافة الموقع إلى شاشة الهاتف أو تثبيته على الكمبيوتر بعد تسجيل الدخول، أصبح يحمل الاسم والشعار الظاهرين أعلى القائمة الجانبية، أو اسم المكتب وشعاره في بوابة العملاء. وعلى الهاتف، يوضح سطر في صفحة تسجيل الدخول أن الدخول يأتي أولًا. ويحتفظ iPhone بالأيقونة الموجودة عليه حتى إزالتها وإضافتها من جديد.",
    },
    {
        on: "2026-12-28",
        en: "Once you sign in, the browser tab shows the page you're on, then the name and logo at the top of your side menu, in place of Nizmo's. In the client's area, it's the office's. The sign-in page is as it was.",
        ar: "بعد تسجيل الدخول، يعرض تبويب المتصفح اسم الصفحة ثم الاسم والشعار الظاهرين أعلى القائمة الجانبية بدلًا من Nizmo، ويعرض في بوابة العملاء اسم المكتب وشعاره. وتبقى صفحة تسجيل الدخول كما هي.",
    },
    {
        on: "2026-12-28",
        en: "Names now show in the page's language on the last screens that kept them in English: a person's profile and history, the team leaders to pick from, Usernames and its Excel file, and the client on Locations.",
        ar: "أصبحت الأسماء تظهر بلغة الصفحة في آخر الشاشات التي كانت تعرضها بالإنجليزية: صفحة الموظف وسجله، وقائمة قادة الفرق عند الاختيار، وأسماء المستخدمين وملف Excel الخاص بها، والعميل في صفحة المواقع.",
    },
    {
        on: "2026-12-28",
        en: "On an Arabic page, whoever wrote a task's notes or checked in, paid a cost charged to a client, or handed custody on now shows by their Arabic name, including on what was recorded before.",
        ar: "في الصفحة العربية، أصبح مَن كتب ملاحظات المهمة أو سجّل موقعه فيها، ومَن دفع تكلفة محمّلة على عميل، ومَن سلّم عهدة، يظهر باسمه العربي، حتى فيما سُجّل من قبل.",
    },
    {
        on: "2026-12-28",
        en: "On a task or an obligation decided from now on, the name of whoever decided it, beside its status, shows in the page's language. Those decided before keep the name they were saved with.",
        ar: "في المهام والالتزامات التي يُتخذ فيها قرار من الآن، يظهر اسم مَن اتخذه بجوار الحالة بلغة الصفحة. أما ما اتُّخذ فيه قرار من قبل فيبقى بالاسم المحفوظ معه.",
    },
    {
        on: "2026-12-28",
        en: "New notifications about a client's record that is expiring, or a recurring fee that stopped, name the client in your language: in Arabic on an Arabic page.",
        ar: "أصبحت الإشعارات الجديدة عن سجل عميل يقترب انتهاؤه، أو أتعاب متكررة توقفت، تذكر اسم العميل بلغتك: بالعربية في الصفحة العربية.",
    },
    {
        on: "2026-12-28",
        en: "New notifications name people in your language: on an Arabic page, whoever asked for a day off, sent an expense or handed in work shows by their Arabic name. Notifications already sent stay as they were.",
        ar: "أصبحت الإشعارات الجديدة تذكر الأشخاص بلغتك: في الصفحة العربية يظهر مَن طلب إجازة أو أرسل مصروفًا أو سلّم عملًا باسمه العربي. أما الإشعارات المرسلة من قبل فتبقى كما هي.",
    },
    {
        on: "2026-12-28",
        en: "Your own name, in the account menu at the top, now shows in the page's language: in Arabic on an Arabic page. A name changed on your page shows there within a minute, with no need to sign in again.",
        ar: "أصبح اسمك في قائمة الحساب أعلى الصفحة يظهر بلغة الصفحة: بالعربية في الصفحة العربية. وعند تغيير الاسم في صفحتك، يظهر الاسم الجديد خلال دقيقة دون تسجيل الدخول من جديد.",
    },
    {
        on: "2026-12-28",
        en: "The invitation a client's people get by email, and the page it opens, now name your office and the client in the reader's own language. The email names whoever sent it that way too.",
        ar: "أصبحت رسالة الدعوة التي تصل إلى أفراد العميل، والصفحة التي تفتحها، تذكران اسم المكتب والعميل بلغة القارئ. وتذكر الرسالة اسم المُرسل بلغتها أيضًا.",
    },
    {
        on: "2026-12-28",
        en: "After signing in on a browser set to the other language, the side menu is now all in your language from the first page. Some names, such as Tasks and Clients, stayed in the browser's language until the page was reloaded.",
        ar: "عند تسجيل الدخول من متصفح مضبوط على اللغة الأخرى، تظهر القائمة الجانبية كلها بلغتك من أول صفحة. كانت بعض الأسماء، مثل المهام والعملاء، تبقى بلغة المتصفح حتى إعادة تحميل الصفحة.",
    },
    {
        on: "2026-12-28",
        en: "Tasks and Obligations beside My work this week on the dashboard now open on what's due in the next 7 days, as the section shows, where they opened the whole list. The status filter of both lists has Due in the next 7 days too.",
        ar: "أصبح رابطا المهام والالتزامات بجوار «عملي هذا الأسبوع» في لوحة التحكم يفتحان المستحق خلال ٧ أيام كما يظهر في القسم، بدلًا من القائمة كلها. وأُضيف «مستحقة خلال ٧ أيام» إلى تصفية الحالة في القائمتين.",
    },
    {
        on: "2026-12-28",
        en: "Whoever approves overtime now gets a notification when a day's overtime is waiting for a decision. Several days found together come as one notification, which opens the list on the Requests page.",
        ar: "يصل الآن إشعار إلى من يعتمد العمل الإضافي عندما يكون عمل إضافي ليوم ما بانتظار القرار. وإذا وُجدت عدة أيام معًا، يصل بها إشعار واحد يفتح القائمة في صفحة الطلبات.",
    },
    {
        on: "2026-12-27",
        en: "Nizmo's program on the office's server now reads the tax portal at 8 in the morning, or once the server is on. If another program there uses the portal, each waits until the other is done. What it reads arrives all together at the end, and after a restart or a power cut it goes on from where it stopped.",
        ar: "أصبح برنامج Nizmo على خادم المكتب يقرأ بوابة الضرائب الساعة ٨ ص، أو عند فتح الخادم. وإن كان برنامج آخر هناك يستخدم البوابة، ينتظر كل منهما انتهاء الآخر. ويصل ما قرأه كله معًا في النهاية، وبعد إعادة التشغيل أو انقطاع الكهرباء يكمل من حيث توقف.",
    },
    {
        on: "2026-12-27",
        en: "Clients can now see what comes from the Tax Authority. Their portal has a new tab with the official letters, alerts and notifications shown to them, and they get a notification for new ones. On a client's page, Show to client and Hide from client decide it for any line. For a copy of a letter, the client contacts the accountant.",
        ar: "يمكن للعملاء الآن متابعة ما يصل من مصلحة الضرائب. في بوابتهم تبويب جديد يعرض الخطابات الرسمية والتنبيهات والإشعارات الظاهرة لهم، ويصلهم إشعار بالجديد منها. وفي صفحة العميل، يحدّد «إظهار للعميل» و«إخفاء عن العميل» ما يظهر من أي سطر. وللحصول على نسخة من خطاب، يتواصل العميل مع المحاسب.",
    },
    {
        on: "2026-12-27",
        en: "A client's page has a new section, From the Tax Authority, with the official letters, alerts and notifications the office's server reads from the tax portal. After each run, the client's responsible accountant gets one notification saying how many are new, or which claim couldn't be read.",
        ar: "في صفحة العميل قسم جديد، من مصلحة الضرائب، يعرض الخطابات الرسمية والتنبيهات والإشعارات التي يقرؤها خادم المكتب من بوابة الضرائب. وبعد كل تشغيل يصل إلى المحاسب المسؤول عن العميل إشعار واحد بعدد الجديد منها، أو بالمطالبة التي تعذّرت قراءتها.",
    },
    {
        on: "2026-12-27",
        en: "The program for the office's server is ready. Every morning at 7 it reads the tax portal for each client and sends what's new, and the clients' tax passwords stay encrypted on that server. The round \"i\" beside Tax server opens the setup steps, to follow on screen or print.",
        ar: "أصبح برنامج خادم المكتب جاهزًا. يقرأ كل يوم الساعة ٧ ص بوابة الضرائب لكل عميل ويرسل الجديد، وتبقى كلمات مرور العملاء مشفّرة على ذلك الخادم. وعلامة «i» بجوار خادم الضرائب تفتح خطوات الإعداد، لاتباعها على الشاشة أو طباعتها.",
    },
    {
        on: "2026-12-27",
        en: "Clients' tax claims can come from a program on the office's server, instead of a file uploaded by hand. A client's page says when they were sent, and warns in red when the tax portal refuses that client's password. Whoever may update tax positions can match a client the server sent to the client here with one press.",
        ar: "يمكن أن تصل المطالبات الضريبية للعملاء من برنامج على خادم المكتب، بدلًا من ملف يُرفع يدويًا. وتوضح صفحة العميل موعد إرسالها، ويظهر تنبيه أحمر إذا رفضت بوابة الضرائب كلمة مرور هذا العميل. ولمن يمكنه تحديث المواقف الضريبية مطابقة العميل الذي أرسله الخادم مع العميل هنا بضغطة واحدة.",
    },
    {
        on: "2026-12-27",
        en: "A client can have a tax number. It's optional, it's in the form that adds or edits a client and on the client's page, and no two of your clients can have the same one.",
        ar: "يمكن إضافة رقم التسجيل الضريبي للعميل. الرقم اختياري، ويظهر في نموذج إضافة العميل وتعديله وفي صفحته، ولا يمكن أن يتكرر الرقم نفسه لدى عميلين.",
    },
    {
        on: "2026-12-27",
        en: "Whoever decides permission hours, missions or missing punches now gets a notification as soon as someone asks for one or reports one. It opens the request, ready to decide.",
        ar: "يصل الآن تنبيه إلى من يبتّ في طلبات الإذن أو المأموريات أو البصمات الناقصة فور تقديم الطلب أو الإبلاغ. ويفتح التنبيه الطلب نفسه للبت فيه.",
    },
    {
        on: "2026-12-27",
        en: "Scanned PDFs are made smaller before they're uploaded, still clear to read, so they upload faster. A PDF signed electronically is uploaded exactly as it is.",
        ar: "يُصغَّر حجم ملفات PDF الممسوحة ضوئيًا قبل رفعها مع بقائها واضحة للقراءة، فيصبح رفعها أسرع. أما ملف PDF الموقّع إلكترونيًا فيُرفع كما هو تمامًا.",
    },
    {
        on: "2026-12-26",
        en: "On a phone or a tablet, Take a photo now opens the camera wherever photos can be attached. Photos are made smaller before they're uploaded, still clear to read, so they upload faster, and one of up to 10 MB can be attached.",
        ar: "على الهاتف أو الجهاز اللوحي، يفتح زر «التقاط صورة» الكاميرا الآن في كل مكان يقبل إرفاق الصور. ويُصغَّر حجم الصور قبل رفعها مع بقائها واضحة للقراءة، فيصبح رفعها أسرع، ويمكن إرفاق صورة حتى ١٠ ميجابايت.",
    },
    {
        on: "2026-12-26",
        en: "A photo or a PDF attached to anything now opens in a window inside Nizmo: zoom in on a photo, move to the next attachment, or download it. Every file shows its type, such as Photo or PDF, in place of its extension, and a task's attachments keep their own names.",
        ar: "تُفتح الصور وملفات PDF المرفقة الآن في نافذة داخل Nizmo: يمكن تكبير الصورة، والانتقال إلى المرفق التالي، وتحميل الملف. ويظهر نوع كل ملف، مثل «صورة» أو «PDF»، بدلًا من امتداده، وتحتفظ مرفقات المهام بأسمائها.",
    },
    {
        on: "2026-12-26",
        en: "Attachments, receipts and documents now open from Nizmo itself, only for whoever may see the item they're on. A link you copy to one opens for those people alone, while they're signed in.",
        ar: "تُفتح المرفقات والإيصالات والمستندات الآن من Nizmo نفسه، لمن يحق له الاطلاع على العنصر المرفقة به فقط. وإذا نسخت رابط أحدها، فلن يفتح إلا لهؤلاء أثناء تسجيل دخولهم.",
    },
    {
        on: "2026-12-26",
        en: "Task requests and Recurring fees, under Needs your decision on the dashboard, now open on exactly what they count. Task requests has a new filter, Waiting on you: requests to review and approved ones ready to create. Client expenses can show the recurring fees waiting for approval on their own.",
        ar: "أصبح الضغط على «طلبات المهام» و«الأتعاب المتكررة» ضمن «بحاجة لقرارك» في لوحة التحكم يفتح ما يعدّه الرقم بالضبط. وفي صفحة طلبات المهام تصفية جديدة باسم «بانتظارك» تجمع الطلبات بانتظار المراجعة والجاهزة للإنشاء. ويمكن في مصروفات العملاء عرض الأتعاب المتكررة بانتظار الاعتماد وحدها.",
    },
    {
        on: "2026-12-26",
        en: "Adding Nizmo to a phone's home screen now shows its proper icon and name, on iPhone and Android, and it opens full screen like an app. If you added it before, remove the old icon and add it again.",
        ar: "عند إضافة Nizmo إلى الشاشة الرئيسية للهاتف يظهر الآن بأيقونته واسمه الصحيحين على iPhone وAndroid، ويُفتح بملء الشاشة كتطبيق. من أضافه من قبل يحذف الأيقونة القديمة ثم يضيفه مرة أخرى.",
    },
    {
        on: "2026-12-26",
        en: "Tasks and Obligations can be filtered by when they were completed: this month, last month, this year or last year. The Expenses and Client expenses tabs can be filtered the same way by when an expense was approved.",
        ar: "يمكن الآن تصفية المهام والالتزامات حسب وقت اكتمالها: هذا الشهر أو الشهر الماضي أو هذا العام أو العام الماضي. ويمكن كذلك تصفية تبويبي المصروفات ومصروفات العملاء حسب وقت اعتماد المصروف.",
    },
    {
        on: "2026-12-26",
        en: "The dashboard starts with your punch today: when you came, when you left, and whether you were on time. A fingerprint terminal's punch can take a few minutes to show. Whoever sees other people's attendance also has how many came today, are on leave, and haven't punched yet.",
        ar: "أصبحت لوحة التحكم تبدأ ببصمتك اليوم: وقت حضورك، ووقت انصرافك، وهل كنت في الموعد. وقد تستغرق بصمة الجهاز بضع دقائق حتى تظهر. ولمن يرى حضور الآخرين عدد من حضر اليوم، ومن في إجازة، ومن لم يسجّل بعد.",
    },
    {
        on: "2026-12-26",
        en: "Client records expiring soon on the dashboard are now those that expire within 30 days, reminder or not. Before, a record counted only from its reminder day. Reminders are still sent on the days set for each record. On Records, Expiring soon and Expired now leave out archived clients' records, which have a filter of their own.",
        ar: "أصبحت سجلات العملاء التي تنتهي قريبًا في لوحة التحكم هي ما ينتهي خلال ٣٠ يومًا، سواء حُدِّد لها تذكير أم لا. وكان السجل لا يُحتسب قبل ذلك إلا من يوم تذكيره. وتُرسل التذكيرات كما هي في الأيام المحددة لكل سجل. وفي صفحة السجلات، لم تعد التصفيتان «تنتهي قريبًا» و«منتهية» تعرضان سجلات العملاء المؤرشفين، ولها الآن تصفية خاصة بها.",
    },
    {
        on: "2026-12-26",
        en: "The dashboard shows your own work first: what's overdue on you, then My work this week, your tasks and obligations together, nearest first. Whoever leads a team has theirs too, under the team's. Your day off credit has your latest request under it.",
        ar: "أصبحت لوحة التحكم تعرض عملك أولاً: المتأخر عليك، ثم «عملي هذا الأسبوع» وفيه مهامك والتزاماتك معًا، الأقرب موعدًا أولاً. ولمن يقود فريقًا عمله هو أيضًا بعد عمل الفريق. وتحت رصيد إجازاتك آخر طلب لك.",
    },
    {
        on: "2026-12-26",
        en: "The dashboard has a new order. What needs your decision comes first, now with expenses waiting for approval and every kind of employee request, then overdue tasks beside overdue obligations, each with how many there are. Client records that expired or expire soon are one small line, and so are the month's bonuses and deductions.",
        ar: "أصبحت لوحة التحكم بترتيب جديد: ما يحتاج إلى قرارك أولاً، ومعه الآن المصروفات بانتظار الاعتماد وكل أنواع طلبات الموظفين، ثم المهام المتأخرة وبجوارها الالتزامات المتأخرة مع عدد كل منها. وأصبحت سجلات العملاء المنتهية والتي تنتهي قريبًا في سطر واحد صغير، وكذلك مكافآت الشهر وخصوماته.",
    },
    {
        on: "2026-12-26",
        en: "Tasks and Obligations can be filtered by Overdue: past their deadline, or its extension, and not handed in yet. An obligation that has been handed in is no longer marked overdue in the list, as on its own page.",
        ar: "يمكن الآن تصفية المهام والالتزامات حسب «متأخرة»: ما تجاوز موعده النهائي أو موعد تمديده ولم يُسلَّم بعد. والالتزام الذي سُلِّم لم يعد يظهر متأخرًا في القائمة، كما في صفحته.",
    },
    {
        on: "2026-12-24",
        en: "Reset points is gone from the Employees page. To see how someone did in one month or one year, pick the period instead: nobody's points or ratings are lost.",
        ar: "أُزيل خيار إعادة تعيين النقاط من صفحة الموظفين. ولمعرفة أداء الموظف في شهر أو عام معين، تُختار الفترة بدلاً من ذلك، دون فقدان أي نقاط أو تقييمات.",
    },
    {
        on: "2026-12-24",
        en: "Performance can now be seen for the period you pick: last month, this month, last year, this year or all time, on the dashboard, the Employees page and each employee's page. The last two also take a custom period. The Employees page opens with the best performance first, with each person's rank beside their name once 3 of their works are rated in the period.",
        ar: "يمكن الآن عرض الأداء للفترة التي تختارها: الشهر الماضي أو هذا الشهر أو العام الماضي أو هذا العام أو كل الفترات، في لوحة التحكم وصفحة الموظفين وصفحة كل موظف، مع إمكانية اختيار فترة مخصصة في الصفحتين الأخيرتين. وتُفتح صفحة الموظفين مرتبة حسب الأداء، الأعلى أولاً، ويظهر المركز بجوار اسم كل من لديه ٣ أعمال مُقيَّمة على الأقل في الفترة.",
    },
    {
        on: "2026-12-23",
        en: "Suspended days can now be decided on the Payroll page while the person is still suspended: deducted from the salary or paid, for that month only. A month can't be approved until everyone's suspended days are decided, and a decision can be changed until then.",
        ar: "يمكن الآن تحديد أجر أيام الإيقاف من صفحة الرواتب والحساب ما زال موقوفًا: تُخصم من الراتب أو تُدفع، لذلك الشهر فقط. ولا يمكن اعتماد الشهر قبل تحديد أيام الإيقاف لكل موظف، ويمكن تغيير القرار حتى ذلك الحين.",
    },
    {
        on: "2026-12-23",
        en: "Making a suspended account active again now asks whether the days it was suspended are deducted from the salary or paid, and the payslip follows the answer. A day that's also leave deducted from the salary is deducted once.",
        ar: "عند إعادة تفعيل حساب موقوف يظهر الآن سؤال: هل تُخصم أيام الإيقاف من الراتب أم تُدفع؟ ويتبع كشف الراتب الإجابة. واليوم الذي يقع أيضًا ضمن إجازة مخصومة من الراتب يُخصم مرة واحدة.",
    },
    {
        on: "2026-12-23",
        en: "Coming back to a list now finds it as you left it. Open an item from page 3, or with a search or a filter on, and the browser's Back or the link above the item's title returns you to the same page, search and filters. This works in every list, and a reload keeps them too.",
        ar: "عند العودة إلى أي قائمة تجدها الآن كما تركتها. إذا فتحت عنصرًا من الصفحة ٣ أو مع بحث أو تصفية، يعيدك زر الرجوع في المتصفح أو الرابط أعلى عنوان العنصر إلى الصفحة نفسها بالبحث والتصفية نفسيهما. ينطبق ذلك على كل القوائم، وتبقى كذلك عند إعادة تحميل الصفحة.",
    },
    {
        on: "2026-12-23",
        en: "An expense you added by mistake can be deleted while it waits for approval: Withdraw is now Delete, on the Expenses tab and in My costs. A client expense you recorded can be deleted before it's approved too, from its row's menu. Its receipt is deleted with it, and once it's approved or rejected it stays.",
        ar: "يمكن حذف المصروف المُضاف بالخطأ ما دام بانتظار الاعتماد: أصبح زر «سحب» هو «حذف» في تبويب المصروفات وفي «تكاليفي». ويمكن أيضًا حذف مصروف العميل قبل اعتماده لمن سجّله، من قائمة الصف. ويُحذف الإيصال معه، وبعد الاعتماد أو الرفض يبقى المصروف كما هو.",
    },
    {
        on: "2026-12-23",
        en: "A client's page is shorter: its tax claims, people who can sign in, locations, charges, records and sections each show 5 at a time, with page numbers under them. Issued statements, on the client's statement page, do the same.",
        ar: "أصبحت صفحة العميل أقصر: تعرض كلٌّ من المطالبات الضريبية وحسابات بوابة العملاء والمواقع والمستحقات وسجلات العملاء والأقسام ٥ عناصر في الصفحة، وتحتها أرقام الصفحات. وكذلك الكشوف الصادرة في صفحة كشف حساب العميل.",
    },
    {
        on: "2026-12-22",
        en: "Client expenses and Cash accounts have a clearer layout. Each client expense shows its total with the expense and fee under it, and everything except Approve is in the row's menu. Cash accounts are listed with their balance and last movement, and each opens on its own page, with its movements and the balance after each one.",
        ar: "أصبحت مصروفات العملاء والحسابات النقدية أوضح. يظهر إجمالي كل مصروف وتحته المصروف والأتعاب، وكل الإجراءات عدا الاعتماد في قائمة الصف. وتُعرض الحسابات النقدية بأرصدتها وآخر حركة لكل منها، ويُفتح كل حساب في صفحة خاصة به حركاتُه والرصيد بعد كل حركة.",
    },
    {
        on: "2026-12-22",
        en: "The client portal reads better: a client's Arabic name on Arabic pages, titles in line with their dates, a clear note in a section with no records yet, and a way back from Security settings. A client's issued statements now fit their table, with a count.",
        ar: "تحسينات على بوابة العملاء: اسم العميل بالعربية في الصفحات العربية، والعناوين بمحاذاة تواريخها، وتوضيح في كل قسم لا يضم سجلات بعد، ورابط للرجوع من إعدادات الأمان. وأصبح جدول الكشوف الصادرة للعميل يتسع لكل أعمدته، مع عدد الكشوف.",
    },
    {
        on: "2026-12-22",
        en: "Costs, cash accounts, task requests and nested tasks are easier to read. Every row button in Client expenses now fits, the Costs tabs keep each name on one line on phones, and New cash account sits beside the page's title. A nested task opens with only the task being worked on, and says when it finished only once it has. On Arabic pages, whoever added a cost, or recorded custody or a cash account movement, is shown by their Arabic name.",
        ar: "أصبحت التكاليف والحسابات النقدية وطلبات المهام والمهام المتداخلة أسهل في القراءة. تظهر الآن كل أزرار الصفوف في مصروفات العملاء كاملة، ويبقى اسم كل تبويب من تبويبات التكاليف في سطر واحد على الهاتف، وأصبح زر إضافة حساب نقدي بجوار عنوان الصفحة. وتُفتح المهمة المتداخلة على المهمة الجاري العمل عليها فقط، ولا يظهر تاريخ انتهائها إلا بعد أن تنتهي. وفي الصفحات العربية يظهر بالاسم العربي من أضاف التكلفة أو سجّل العهدة أو حركة الحساب النقدي.",
    },
    {
        on: "2026-12-22",
        en: "Changing or resetting your password, or turning two-factor off, now also ends the 30 days of trust you gave any browser. If you use two-factor, you enter a code the next time you sign in, and can trust the browser again.",
        ar: "تغيير كلمة المرور أو إعادة تعيينها، أو إيقاف المصادقة الثنائية، يُنهي الآن أيضًا الثقة الممنوحة لأي متصفح لمدة ٣٠ يومًا. ومن يستخدم المصادقة الثنائية يُدخل رمزًا عند تسجيل الدخول التالي، ويمكنه الوثوق بالمتصفح مرة أخرى.",
    },
    {
        on: "2026-12-22",
        en: "Every employee now has a mobile phone number. Add employee asks for it, and anyone without one is asked at their next sign-in, before the dashboard opens. It's the number that was called the WhatsApp number: it can be changed from the profile, but no longer removed.",
        ar: "أصبح لكل موظف رقم هاتف محمول. تطلبه صفحة إضافة موظف، ومن ليس له رقم يُطلب منه عند تسجيل الدخول التالي قبل فتح لوحة التحكم. وهو الرقم الذي كان اسمه رقم واتساب: يمكن تغييره من الصفحة الشخصية، ولم يعد من الممكن إزالته.",
    },
    {
        on: "2026-12-22",
        en: "Clients' people can protect their portal account with two-factor sign-in, from Security settings in their account menu: a code from an authenticator app, or one sent by email, with the option to trust a browser for 30 days. The office can require it for all of them, from the Client portal tab in Settings, and remove it for someone who lost their phone. Each of them is told, in the portal and by email, when their password or two-factor changes, or when their account is opened from a new browser.",
        ar: "يمكن الآن لأشخاص العملاء حماية حساباتهم في البوابة بالمصادقة الثنائية، من «إعدادات الأمان» في قائمة الحساب: رمز من تطبيق مصادقة أو رمز يصل بالبريد، مع إمكانية الوثوق بالمتصفح لمدة ٣٠ يومًا. ويمكن للمكتب اشتراطها عليهم جميعًا من تبويب بوابة العملاء في الإعدادات، وإزالتها عمّن فقد هاتفه. ويصل لكل منهم تنبيه في البوابة وبالبريد عند تغيير كلمة المرور أو المصادقة الثنائية، أو عند الدخول إلى حسابه من متصفح جديد.",
    },
    {
        on: "2026-12-22",
        en: "A client's portal can be seen as the client sees it: See the portal as the client does, on the client's page, opens it in a new tab for up to 30 minutes, with the same tax position, documents and approved statements. Nothing can be changed there. It needs the new permission of the same name, given to every role that can see portal accounts.",
        ar: "يمكن الآن رؤية بوابة العميل كما يراها هو: يفتحها زر «عرض البوابة كما يراها العميل» في صفحة العميل في تبويب جديد لمدة تصل إلى ٣٠ دقيقة، وفيها الموقف الضريبي والمستندات وكشوف الحساب المعتمدة نفسها. ولا يمكن تغيير أي شيء فيها. وتحتاج إلى الصلاحية الجديدة بالاسم نفسه، وقد أُعطيت لكل دور يرى حسابات البوابة.",
    },
    {
        on: "2026-12-22",
        en: "The client portal has a Documents tab. On a client's page, the client's records sections can now be shown to the client or hidden again: each starts hidden. The client's people see what's shown and can open its files, get a notice in the portal when something is added, and are reminded before a document expires, in the portal and by email. Showing sections needs the new permission Share records with the client, given to every role that can edit records.",
        ar: "أصبح في بوابة العملاء تبويب للمستندات. ومن صفحة العميل يمكن الآن إظهار أقسام سجلاته له أو إخفاؤها مرة أخرى، وكل قسم يبدأ مخفيًا. ويرى أشخاص العميل ما ظهر لهم ويفتحون ملفاته، ويصلهم تنبيه في البوابة عند إضافة شيء، وتذكير قبل انتهاء أي مستند في البوابة وبالبريد. وإظهار الأقسام يحتاج إلى الصلاحية الجديدة «مشاركة السجلات مع العميل»، وقد أُعطيت لكل دور يعدّل السجلات.",
    },
    {
        on: "2026-12-20",
        en: "The client portal now has a bell. When a statement is approved, each of the client's people sees it there and gets an email, in their own language. Each of them can turn these emails off from Notification settings in their account menu. The office's switch for client emails, now called Client notification email, covers both the tax position update and approved statements.",
        ar: "أصبح في بوابة العملاء جرس للتنبيهات. عند اعتماد كشف حساب يراه كل شخص من العميل فيه ويصله بريد بلغته. ويمكن لكل منهم إيقاف هذا البريد من «إعدادات التنبيهات» في قائمة حسابه. ومفتاح المكتب لبريد العملاء، واسمه الآن «بريد تنبيهات العملاء»، يشمل تحديث الموقف الضريبي واعتماد كشوف الحساب.",
    },
    {
        on: "2026-12-20",
        en: "Account statements can be approved before a client sees them: an issued statement waits for approval, then shows in the client portal's new Statements tab, with or without receipts as it was issued. An approval can be undone with a reason, and the latest statement deleted while it isn't approved.",
        ar: "أصبح لكشف الحساب اعتماد قبل أن يراه العميل: ينتظر الكشف الصادر الاعتماد، ثم يظهر في تبويب كشوف الحساب الجديد في بوابة العملاء، بإيصالات أو بدونها كما صدر. ويمكن إلغاء الاعتماد مع ذكر السبب، وحذف آخر كشف ما دام غير معتمد.",
    },
    {
        on: "2026-12-17",
        en: "Recurring fees can now be added for a client on the Costs page's Client expenses tab: the amount, the cost name, how often (once, monthly, every three or six months, or yearly) and the day from 1 to 28. Each one is approved once, then added to the client's account on its day by itself, and can be changed, paused or resumed.",
        ar: "يمكن الآن إضافة أتعاب متكررة على العميل من تبويب مصروفات العملاء في صفحة التكاليف: المبلغ واسم التكلفة والتكرار (مرة واحدة أو شهريًا أو كل ثلاثة أو ستة أشهر أو سنويًا) ويوم الإضافة من ١ إلى ٢٨. ويُعتمد الجدول مرة واحدة، ثم تُضاف كل إضافة إلى حساب العميل تلقائيًا في يومها، ويمكن تعديله أو إيقافه أو استئنافه.",
    },
    {
        on: "2026-12-14",
        en: "When rating finished work, someone's part can now be excluded from rating. It's recorded as 0 of 0, doesn't count in their performance, and they're told. Undo exclusion puts the scale back before the ratings are saved.",
        ar: "عند تقييم عمل منتهٍ يمكن الآن استبعاد تقييم أي شخص عليه. يُسجَّل ٠ من ٠ ولا يدخل في حساب الأداء، ويُرسل إشعار بذلك. وزر «التراجع عن الاستبعاد» يعيد سلّم التقييم قبل حفظ التقييمات.",
    },
    {
        on: "2026-12-14",
        en: "Submission progress on a task or obligation shared by several people now shows a bar with how many have submitted, each person's note, and why someone was asked to resubmit. Request resubmission shows when each person submitted and who is already asked, and its button names who will be asked. When several people share the work, each one sees Hand in your part.",
        ar: "تعرض حالة التسليم في المهمة أو الالتزام المشترك بين أكثر من شخص شريطًا بعدد من سلّموا، وملاحظة كل شخص، وسبب طلب إعادة التسليم. ويعرض طلب إعادة التسليم وقت تسليم كل شخص ومن سبق أن طُلبت منهم الإعادة، ويذكر الزر الأشخاص الذين سيُطلب منهم. وعند اشتراك أكثر من شخص في العمل يظهر لكل منهم «تسليم الجزء الخاص بك».",
    },
    {
        on: "2026-12-14",
        en: "Task requests are easier to follow: one list shows what waits for review, what's ready to create, and what was created, not created or rejected, with who asked, when, the client and the money. An approved request nobody will make a task for can be closed with a reason, and the person who asked is told.",
        ar: "أصبحت متابعة طلبات المهام أسهل: قائمة واحدة تعرض ما ينتظر المراجعة، وما هو جاهز للإنشاء، وما أُنشئ أو لم يُنشأ أو رُفض، مع صاحب الطلب وتاريخه والعميل والمبالغ. ويمكن إغلاق طلب موافَق عليه لن تُنشأ له مهمة مع ذكر السبب، ويُبلَّغ صاحب الطلب.",
    },
    {
        on: "2026-12-14",
        en: "Client expenses on the Costs page show what's pending approval, what's posted but not on a statement yet, and what went on statements this year, with a status filter. A corrected expense shows its newest correction and why, and an expense on an issued statement links to that statement.",
        ar: "تعرض مصروفات العملاء في صفحة التكاليف ما ينتظر الموافقة، وما رُحّل ولم يدخل كشفًا بعد، وما دخل كشوف هذا العام، مع تصفية بالحالة. ويظهر تحت المصروف المصحّح آخر تصحيح وسببه، ويرتبط المصروف الذي على كشف صادر بذلك الكشف.",
    },
    {
        on: "2026-12-14",
        en: "When there's no internet connection, a light red badge now shows in the top bar instead of a bar across the page, and buttons that need the internet are greyed out. When the connection returns, the badge turns green for 3 seconds and then goes.",
        ar: "عند انقطاع الاتصال بالإنترنت تظهر الآن شارة حمراء فاتحة في الشريط العلوي بدلًا من شريط يمتد على الصفحة، وتظهر الأزرار التي يلزمها الإنترنت باهتة. وعند عودة الاتصال تصبح الشارة خضراء لثلاث ثوانٍ ثم تختفي.",
    },
    {
        on: "2026-12-14",
        en: "Paying back task costs is clearer: each person shows on one line with their costs under it, each way to pay says what it does, paying from custody shows what's left for each person and warns when it goes below zero, and the button says how many costs and how much.",
        ar: "أصبح رد تكاليف المهام أوضح: يظهر كل شخص في سطر وتحته تكاليفه، وتوضح كل طريقة للرد ما تفعله، ويعرض الرد من العهدة ما يتبقى لكل شخص وينبّه إذا نزلت عن الصفر، ويذكر الزر عدد التكاليف ومبلغها.",
    },
    {
        on: "2026-12-14",
        en: "Transferring a task you share with others now counts as your own submission: the task waits for the others to submit before it goes for review. Edit task stays at the top of the page while people are asked to resubmit.",
        ar: "نقل مهمة مشتركة مع آخرين يُحسب الآن تسليمًا منك أنت فقط، وتنتظر المهمة تسليم الباقين قبل أن تذهب للمراجعة. ويبقى زر تعديل المهمة أعلى الصفحة أثناء طلب إعادة التسليم.",
    },
    {
        on: "2026-12-12",
        en: "Nested tasks stay on one page. Add and review tasks in their own cards, expand approved tasks when needed, and finish the group once every task is approved.",
        ar: "تظهر المهام المرتبطة في صفحة واحدة. يمكن إضافة المهام ومراجعتها في بطاقاتها، وتوسيع بطاقات المهام المعتمدة عند الحاجة، وإنهاء المجموعة بعد اعتماد جميع المهام.",
    },
    {
        on: "2026-12-12",
        en: "Tasks and obligations show who has submitted. The last required submission sends the work for review. When sending it back, you can choose who must resubmit and set a new deadline in the same dialog if it is overdue.",
        ar: "تُظهر المهام والالتزامات مَن سلّم العمل. ويُرسل العمل للمراجعة بعد آخر تسليم مطلوب. وعند إعادته، يمكنك اختيار مَن عليه إعادة التسليم وتحديد موعد نهائي جديد في النافذة نفسها إذا انتهت المهلة.",
    },
    {
        on: "2026-12-12",
        en: "A task or obligation waiting for confirmation can be sent back to In progress from its page. If its deadline has passed, set a new one when sending it back.",
        ar: "يمكن إعادة مهمة أو التزام بانتظار التأكيد إلى قيد التنفيذ من صفحته. وإذا انقضى الموعد النهائي، يُحدَّد موعد جديد عند الإعادة.",
    },
    {
        on: "2026-12-11",
        en: "Performance is easier to read: an employee's page shows the overall score large, then tasks and obligations, each with a bar, and marks work not rated yet. Recent work shows each score out of ten. Home's top performers are numbered, with a link to everyone's scores.",
        ar: "أصبح الأداء أسهل في القراءة: تعرض صفحة الموظف النسبة الإجمالية بخط كبير، ثم المهام والالتزامات، لكلٍّ منها شريط، وتُعلِّم ما لم يُقيَّم بعد. وتعرض أحدث الأعمال كل تقييم من ١٠. وأصبح الأعلى أداءً في الرئيسية مرقّمين، مع رابط إلى نسب الجميع.",
    },
    {
        on: "2026-12-11",
        en: "Picking a client's responsible accountant is a permission of its own, apart from editing clients. Whoever may pick but can't see the tax position now finds the picker on its own card on the client's page.",
        ar: "أصبح اختيار المحاسب المسؤول عن العميل صلاحية مستقلة عن تعديل العملاء. ومن يحق له الاختيار ولا يرى الموقف الضريبي يجد الاختيار الآن في بطاقة مستقلة على صفحة العميل.",
    },
    {
        on: "2026-12-11",
        en: "Custody is paid from somewhere: Give custody asks to pay from a cash account or from your own custody, and shows what's left after it. Cash accounts keep their balance and every movement, and a transfer made by mistake can be reversed. Only people whose role has Hold custody can be given custody.",
        ar: "أصبحت العهدة تُدفع من مصدر: يسأل إعطاء العهدة عن الدفع من حساب نقدي أو من عهدتك، ويعرض الرصيد بعد الدفع. تحتفظ الحسابات النقدية برصيدها وبكل حركة، ويمكن عكس تحويل تم بالخطأ. ولا يُعطى العهدة إلا من يملك دوره صلاحية حمل العهدة.",
    },
    {
        on: "2026-12-11",
        en: "Task requests take the place of General requests: ask for a task with a title, a description and, if you like, a client, fees and expected cost. Whoever approves can change it, approve it or reject it with a reason, and you're told either way. An approved request opens the task form filled in, and the task links back to it. Every task now shows Fees and Expected cost for reference. General requests already sent stay readable.",
        ar: "حلّت طلبات المهام محل الطلبات العامة: اطلب مهمة بعنوان ووصف، ويمكن إضافة عميل وأتعاب وتكلفة متوقعة. ويمكن لمن يعتمد الطلب أن يعدّله أو يعتمده أو يرفضه مع ذكر السبب، ويصلك إشعار في الحالتين. ويفتح الطلب المعتمد نموذج المهمة معبّأً، وترتبط المهمة به. وتظهر في كل مهمة الآن الأتعاب والتكلفة المتوقعة للاطلاع فقط. وتبقى الطلبات العامة المرسلة من قبل متاحة للقراءة.",
    },
    {
        on: "2026-12-11",
        en: "The date picker's month and year are buttons: the month opens all twelve months and the year a list of years, so a date far away is a couple of taps. Choosing one only moves the calendar; the date you picked stays.",
        ar: "أصبح الشهر والسنة في منتقي التاريخ زرَّين: يفتح الشهر الشهور الاثني عشر وتفتح السنة قائمة بالسنوات، فيصل التاريخ البعيد بلمستين. واختيار أحدهما يحرّك التقويم فقط، ويبقى التاريخ المختار كما هو.",
    },
    {
        on: "2026-12-11",
        en: "A final settlement now includes the last month's bonuses and deductions, in days or EGP, each as a line of its own on End contract, the settlement statement and its email.",
        ar: "أصبحت التسوية النهائية تشمل مكافآت وخصومات الشهر الأخير، بالأيام أو بالجنيه المصري، ولكلٍّ منها سطر مستقل في إنهاء العقد وكشف التسوية ورسالتها.",
    },
    {
        on: "2026-12-11",
        en: "A bonus or deduction can be a fixed amount in EGP as well as days. Each shows on the payslip as a line of its own, and notices show numbers in Arabic digits in Arabic.",
        ar: "يمكن أن تكون المكافأة أو الخصم مبلغًا ثابتًا بالجنيه المصري إلى جانب الأيام. ويظهر كلٌّ منها في قسيمة الراتب سطرًا مستقلًّا، وتظهر الأرقام في الإشعارات بالأرقام العربية في العربية.",
    },
    {
        on: "2026-12-11",
        en: "Costs has a Client expenses tab: record money spent for a client, with a fee charged to them. Once approved, it goes on the client's statement as one line with the expense, the fee and their total. Issuing a statement keeps a fixed copy you can print.",
        ar: "أصبح في التكاليف تبويب «مصروفات العملاء»: يُسجَّل فيه ما أُنفق لعميل، مع أتعاب تُحتسب عليه. وبعد اعتماده يظهر في كشف حساب العميل سطرًا واحدًا فيه المصروف والأتعاب ومجموعهما. وعند إصدار كشف الحساب تُحفظ منه نسخة ثابتة قابلة للطباعة.",
    },
    {
        on: "2026-12-11",
        en: "Home shows how many client records are expiring soon or have expired, each linking to the matching list on Records. A record with a reminder counts from its reminder day, and records of archived clients aren't counted.",
        ar: "تعرض الصفحة الرئيسية عدد سجلات العملاء التي تنتهي قريبًا أو انتهت، ولكلٍّ منهما رابط إلى القائمة المطابقة في السجلات. ويُحسب السجل ذو التذكير من يوم تذكيره، ولا تُحسب سجلات العملاء المؤرشفين.",
    },
    {
        on: "2026-12-11",
        en: "Settings can now choose how costs and expenses are paid back: in cash, from running custody, on the next payslip, or any of them. Choosing only custody or only the payslip pays new task costs that way as soon as the task is reviewed, and says why when it can't.",
        ar: "أصبح بالإمكان من الإعدادات اختيار طريقة ردّ التكاليف والمصروفات: نقدًا، أو من العهدة الجارية، أو في قسيمة الراتب التالية، أو أيّها. وعند اختيار العهدة وحدها أو القسيمة وحدها تُردّ تكاليف المهام الجديدة بها فور مراجعة المهمة، مع بيان السبب إن تعذّر ذلك.",
    },
    {
        on: "2026-12-11",
        en: "Someone whose last working day is the last day of a month now has that month's salary on their final settlement, and what they owe is taken from it, as for any other day.",
        ar: "من يكون آخر يوم عمل له هو آخر يوم في الشهر يُحسب له الآن راتب ذلك الشهر في التسوية النهائية، ويُخصم منها ما عليه، كما في أي يوم آخر.",
    },
    {
        on: "2026-12-11",
        en: "Employee costs can be paid back one by one: Pay back beside each cost, in cash, from running custody or on the next payslip. Paying several at once first shows the exact costs and totals for each person.",
        ar: "يمكن ردّ تكاليف الموظفين واحدةً واحدة: «ردّ» بجانب كل تكلفة، نقدًا أو من العهدة الجارية أو في قسيمة الراتب التالية. وعند ردّ عدة تكاليف معًا تظهر أولًا التكاليف والمجاميع بدقة لكل شخص.",
    },
    {
        on: "2026-12-10",
        en: "Custody for a specific task or client is now a setting of its own, off unless it's turned on in Settings. While it's off, custody is given as running custody only, and it can't be turned off while anyone still has custody for a task or a client.",
        ar: "أصبحت العهدة لمهمة بعينها أو لعميل بعينه إعدادًا مستقلًّا، موقوفًا ما لم يُشغَّل من الإعدادات. وما دام موقوفًا فلا تُعطى العهدة إلا عهدةً جارية، ولا يمكن إيقافه ما دامت لدى أحد عهدة لمهمة أو لعميل.",
    },
    {
        on: "2026-12-10",
        en: "Paying back an expense from custody can take the balance below zero, and the dialog shows what's owed after it. Custody then shows what's owed separately, with Settle to record cash paid toward it, and a final settlement pays it too.",
        ar: "يمكن أن يُنزل ردّ المصروف من العهدة رصيدها إلى ما دون الصفر، ويعرض النموذج المبلغ المستحق بعده. ثم تعرض صفحة العهدة المبلغ المستحق على حدة، مع «تسوية» لتسجيل ما دُفع منه نقدًا، وتدفعه التسوية النهائية أيضًا.",
    },
    {
        on: "2026-12-10",
        en: "The attendance policy can be changed from any day whose payroll is still open. The change saved last applies from its date on, and the form says which changes it replaces.",
        ar: "يمكن تغيير سياسة الحضور من أي يوم لم تُعتمد رواتبه بعد. يسري التغيير المحفوظ أخيرًا من تاريخه فصاعدًا، ويذكر النموذج التغييرات التي يحل محلها.",
    },
    {
        on: "2026-12-10",
        en: "My costs shows, above Task costs, what's still to be paid back and what was recorded this month.",
        ar: "تعرض صفحة «تكاليفي» أعلى تكاليف المهام ما لم يُرد بعد وما سُجّل هذا الشهر.",
    },
    {
        on: "2026-12-10",
        en: "Tasks and obligations can be sent back to In progress, with a reason, by whoever has the permission. Work past its deadline gets a new one as it goes back.",
        ar: "يمكن إعادة المهام والالتزامات إلى قيد التنفيذ مع ذكر السبب، لمن لديه هذه الصلاحية. ويُحدَّد موعد نهائي جديد للعمل الذي تجاوز موعده عند إعادته.",
    },
    {
        on: "2026-12-10",
        en: "The note handed in with a task's work can be up to 10,000 characters.",
        ar: "يمكن أن تصل الملاحظة المرفقة بتسليم المهمة إلى ١٠٬٠٠٠ حرف.",
    },
    {
        on: "2026-12-10",
        en: "Ratings can be optional, for tasks and for obligations: finished work is then completed without waiting to be rated, and can still be rated later.",
        ar: "يمكن أن يكون التقييم اختياريًا، للمهام وللالتزامات: فتكتمل الأعمال المنتهية دون انتظار التقييم، مع إمكانية تقييمها لاحقًا.",
    },
    {
        on: "2026-12-10",
        en: "Employee appraisal: each person gets a score from their rated work, and Home shows the top performers.",
        ar: "تقييم أداء الموظفين: يحصل كل شخص على درجة من أعماله المُقيَّمة، وتعرض الصفحة الرئيسية أصحاب الأداء الأعلى.",
    },
    {
        on: "2026-12-10",
        en: "The Expenses statement lists expenses by cost name, to print or download as Excel. Rejected expenses are listed but not counted in the totals.",
        ar: "كشف المصروفات يعرض المصروفات حسب بند التكلفة، للطباعة أو التنزيل بصيغة Excel. تظهر المصروفات المرفوضة دون احتسابها في الإجماليات.",
    },
    {
        on: "2026-12-10",
        en: "Approved expenses not yet paid back are paid on the person's final settlement.",
        ar: "تُسدَّد المصروفات المعتمدة التي لم تُسدَّد بعد ضمن التسوية النهائية لصاحبها.",
    },
    {
        on: "2026-12-10",
        en: "An obligation's details can be changed after it's added, by whoever may edit obligations.",
        ar: "يمكن تعديل تفاصيل الالتزام بعد إضافته، لمن لديه صلاحية تعديل الالتزامات.",
    },
    {
        on: "2026-12-10",
        en: "Payroll deductions can use income tax brackets and insured wage limits, set on the Payroll deductions card.",
        ar: "يمكن أن تعتمد استقطاعات الرواتب على شرائح ضريبة الدخل وحدود الأجر التأميني، من بطاقة استقطاعات الرواتب.",
    },
    {
        on: "2026-12-10",
        en: "A \"No connection\" bar shows while offline, and changes aren't sent until the connection is back.",
        ar: "يظهر شريط «لا يوجد اتصال» عند انقطاع الإنترنت، ولا تُرسَل التغييرات حتى عودة الاتصال.",
    },
    {
        on: "2026-12-10",
        en: "When a session runs out, the page goes back to sign-in.",
        ar: "عند انتهاء الجلسة، تعود الصفحة إلى تسجيل الدخول.",
    },
    {
        on: "2026-12-10",
        en: "Payroll approval waits for task check-ins still being reviewed, and the person is told when a check-in counts.",
        ar: "ينتظر اعتماد الرواتب مراجعة مواقع المهام المعلّقة، ويصل إشعار لصاحب الموقع عند احتسابه حضورًا.",
    },
    {
        on: "2026-12-05",
        en: "A location sent from a task can count as attendance.",
        ar: "يمكن احتساب الموقع المُرسَل من مهمة حضورًا.",
    },
    {
        on: "2026-12-05",
        en: "An obligation's people are reminded a day before it's due.",
        ar: "يصل تذكير لأصحاب الالتزام قبل موعده بيوم.",
    },
    {
        on: "2026-12-05",
        en: "Dates in the notifications list are in Arabic digits in Arabic.",
        ar: "تظهر التواريخ في قائمة الإشعارات بالأرقام العربية في الواجهة العربية.",
    },
    {
        on: "2026-12-04",
        en: "More time can be asked for on a task or an obligation.",
        ar: "يمكن طلب وقت إضافي لمهمة أو التزام.",
    },
    {
        on: "2026-12-04",
        en: "A task's or an obligation's deadline can be extended, and work handed in after it is marked Handed in late.",
        ar: "يمكن تمديد الموعد النهائي لمهمة أو التزام، ويُعلَّم ما يُسلَّم بعده «سُلِّم متأخرًا».",
    },
    {
        on: "2026-12-04",
        en: "An obligation's page has comments and its history.",
        ar: "تضم صفحة الالتزام التعليقات وسجل التغييرات.",
    },
    {
        on: "2026-12-04",
        en: "An obligation's notification opens its page.",
        ar: "يفتح إشعار الالتزام صفحته مباشرة.",
    },
    {
        on: "2026-12-03",
        en: "Rejecting an obligation asks for the reason, and the people on it can hand it in again.",
        ar: "يتطلب رفض الالتزام ذكر السبب، ويمكن لأصحابه تسليمه مرة أخرى.",
    },
    {
        on: "2026-12-03",
        en: "The obligations list updates live, and new ones are marked as they come.",
        ar: "تتحدث قائمة الالتزامات مباشرة، ويُعلَّم الجديد منها فور وصوله.",
    },
    {
        on: "2026-12-03",
        en: "A repeating obligation's next one is made at the deadline, and its people are told.",
        ar: "يُنشأ الالتزام المتكرر التالي عند الموعد النهائي، ويصل إشعار لأصحابه.",
    },
    {
        on: "2026-12-03",
        en: "Error messages are in the page's language.",
        ar: "تظهر رسائل الخطأ بلغة الصفحة.",
    },
    {
        on: "2026-12-01",
        en: "Approved expenses can be paid back on the next payslip.",
        ar: "يمكن سداد المصروفات المعتمدة ضمن كشف الراتب التالي.",
    },
    {
        on: "2026-11-30",
        en: "The version of Nizmo you're on, at the bottom of the side bar and on the sign-in page, with what's new in it.",
        ar: "إصدار Nizmo الحالي أسفل الشريط الجانبي وفي صفحة تسجيل الدخول، مع ما الجديد فيه.",
    },
    {
        on: "2026-11-30",
        en: "An approved expense can be paid back, from the person's custody or in cash, and says how and when it was.",
        ar: "يمكن سداد المصروف المعتمد من عهدة صاحبه أو نقدًا، ويظهر كيف سُدّد ومتى.",
    },
    {
        on: "2026-11-30",
        en: "Expenses: money spent for work is added with its receipt, and approved or rejected on the Expenses tab.",
        ar: "المصروفات: يُضاف ما صُرف للعمل مع إيصاله، ويُعتمد أو يُرفض من تبويب المصروفات.",
    },
    {
        on: "2026-11-29",
        en: "Finished tasks and obligations can be rated by whoever reviews them.",
        ar: "يمكن لمن يراجع المهام والالتزامات المنتهية تقييمها.",
    },
    {
        on: "2026-11-29",
        en: "The home page shows each person their own dashboard, and the overview only to whoever manages others.",
        ar: "تعرض الصفحة الرئيسية لكل شخص لوحته الخاصة، والنظرة العامة لمن يدير غيره فقط.",
    },
]
