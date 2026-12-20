import { isClientAccount } from "@/lib/client-session"
import { whatsappNumber } from "@/lib/whatsapp-number"

export const EMPLOYEE_MOBILE_PATH = "/add-mobile-number"
export const EMPLOYEE_MOBILE_MAX = 40

export function requiredMobileNumber(value: string | null | undefined) {
    if (typeof value === "string" && value.length > EMPLOYEE_MOBILE_MAX) return { ok: false, code: "WHATSAPP_NUMBER_INVALID" } as const
    const parsed = whatsappNumber(value ?? "")
    if (!parsed.ok) return { ok: false, code: "WHATSAPP_NUMBER_INVALID" } as const
    if (!parsed.number) return { ok: false, code: "WHATSAPP_NUMBER_REQUIRED" } as const
    return { ok: true, number: parsed.number } as const
}

type Viewer = { role?: unknown; employeeMobileMissing?: boolean; emailVerified?: boolean; mustChangePassword?: boolean }

export function employeeMobileSetupPending(viewer: Viewer | null | undefined): boolean {
    return !!viewer?.role && viewer.role !== "SUPER_ADMIN" && !isClientAccount(viewer)
        && !!viewer.emailVerified && !viewer.mustChangePassword && viewer.employeeMobileMissing === true
}
