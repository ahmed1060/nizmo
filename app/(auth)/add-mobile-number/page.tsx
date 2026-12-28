import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { accountRefusal } from "@/lib/account-refusal"
import { companyTab } from "@/lib/company-tab"
import { employeeMobileSetupPending } from "@/lib/employee-mobile"
import { sessionHasModule } from "@/lib/features/require"
import { ownColour } from "@/lib/page-brand-colour"
import { pageSession } from "@/lib/page-session"
import { CompanyService } from "@/lib/services/company.service"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { EmployeeMobileStep } from "@/components/sign-in/EmployeeMobileStep"

/** Its tab is the company's already, as the dashboard's is. */
export async function generateMetadata(): Promise<Metadata> {
    const user = (await pageSession())?.user
    if (!user?.companyId) return {}
    const exposure = await CompanyService.settingsExposure(user.companyId)
    return companyTab({ name: user.companyName ?? "", nameAr: user.companyNameAr, logoUrl: user.logoUrl ?? null }, ownColour(user, exposure?.brandColour))
}

export default async function AddMobileNumberPage() {
    const session = await pageSession()
    const user = session?.user
    if (!user?.id) redirect(SESSION_ENDED_PATH)
    if (!employeeMobileSetupPending(user) || accountRefusal(user)) redirect("/dashboard")
    // Clients' people see the number only where the company has the portal they see it in.
    return <EmployeeMobileStep clientsSeeIt={sessionHasModule(session, "TAX_POSITION")} company={{ name: user.companyName ?? "", nameAr: user.companyNameAr, logoUrl: user.logoUrl ?? null }} />
}
