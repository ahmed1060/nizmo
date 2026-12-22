import { redirect } from "next/navigation"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { accountRefusal } from "@/lib/account-refusal"
import { employeeMobileSetupPending } from "@/lib/employee-mobile"
import { sessionHasModule } from "@/lib/features/require"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { EmployeeMobileStep } from "@/components/sign-in/EmployeeMobileStep"

export default async function AddMobileNumberPage() {
    const session = await getServerSession(authOptions)
    const user = session?.user
    if (!user?.id) redirect(SESSION_ENDED_PATH)
    if (!employeeMobileSetupPending(user) || accountRefusal(user)) redirect("/dashboard")
    // Clients' people see the number only where the company has the portal they see it in.
    return <EmployeeMobileStep clientsSeeIt={sessionHasModule(session, "TAX_POSITION")} company={{ name: user.companyName ?? "", nameAr: user.companyNameAr, logoUrl: user.logoUrl ?? null }} />
}
