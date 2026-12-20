import { redirect } from "next/navigation"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { accountRefusal } from "@/lib/account-refusal"
import { employeeMobileSetupPending } from "@/lib/employee-mobile"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import { EmployeeMobileStep } from "@/components/sign-in/EmployeeMobileStep"

export default async function AddMobileNumberPage() {
    const user = (await getServerSession(authOptions))?.user
    if (!user?.id) redirect(SESSION_ENDED_PATH)
    if (!employeeMobileSetupPending(user) || accountRefusal(user)) redirect("/dashboard")
    return <EmployeeMobileStep company={{ name: user.companyName ?? "", nameAr: user.companyNameAr, logoUrl: user.logoUrl ?? null }} />
}
