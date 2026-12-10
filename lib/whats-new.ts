/**
 * What's new (LATER_CHANGES_PLAN.md §7.27; DESIGN.md §5.5), shown when the
 * version label is clicked, newest first. One entry for each change people
 * can see, in plain words in English and Arabic, added with the change
 * itself. Fixes nobody notices aren't listed. The day is when it went live,
 * in the company's calendar, "2026-11-30".
 */
export type WhatsNewItem = { on: string; en: string; ar: string }

export const WHATS_NEW: WhatsNewItem[] = [
    {
        on: "2026-12-10",
        en: "The note handed in with a task's work can be up to 10,000 characters.",
        ar: "يمكن أن تصل الملاحظة المرفقة بتسليم المهمة إلى ١٠٬٠٠٠ حرف.",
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
        en: "Expenses: money spent for the company is added with its receipt, and approved or rejected on the Expenses tab.",
        ar: "المصروفات: يُضاف ما صُرف للشركة مع إيصاله، ويُعتمد أو يُرفض من تبويب المصروفات.",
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
