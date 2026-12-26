import type { TranslationKey } from "@/lib/translations"
import type { RequestKind } from "./kinds"

/** Each kind's name, in the filter, on its rows, and in New request; in the company reports too. */
export const KIND_LABEL: Record<RequestKind, TranslationKey> = {
    internal: "requests_kind_internal",
    // A kind, "Day off", not the side bar's name for its page (found in the browser).
    dayOff: "requests_kind_day_off",
    permission: "requests_kind_permission",
    mission: "requests_kind_mission",
    missingPunch: "requests_kind_missing_punch",
    overtime: "requests_kind_overtime",
    phone: "requests_kind_phone",
    flagged: "requests_kind_flagged",
    nameChange: "requests_kind_name_change",
    // LATER_CHANGES_PLAN.md §7.5, step 3a, PR 449.
    salaryAdvance: "requests_kind_salary_advance",
    // LATER_CHANGES_PLAN.md §7.34, 34b-1.
    moreTime: "requests_kind_more_time",
}
