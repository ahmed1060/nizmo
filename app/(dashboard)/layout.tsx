import { cache } from "react"
import type { Metadata } from "next"
import { redirect } from "next/navigation"
import ReturnPlaces from "@/components/ReturnPlaces"
import UserHeartbeat from "@/components/UserHeartbeat"
import { accountRefusal } from "@/lib/account-refusal"
import { EMPLOYEE_MOBILE_PATH, employeeMobileSetupPending } from "@/lib/employee-mobile"
import { pageSession } from "@/lib/page-session"
import { ManifestLink } from "@/components/ManifestLink"
import { companyTab } from "@/lib/company-tab"
import { SESSION_ENDED_PATH } from "@/lib/session-ended"
import DashboardShell from "@/components/DashboardShell"
import { ViewerProvider } from "@/lib/useCan"
import { pageSystemSettings } from "@/lib/services/system-settings.service"
import { CompanyService } from "@/lib/services/company.service"
import { SCOPED_COMPANY_COOKIE, keepsNizmoName, scopedCompanyId } from "@/lib/company-scope"
import { InstallOfferProvider } from "@/components/install/InstallOffer"
import { INSTALL_COOKIE, readInstallCookie } from "@/lib/install-offer"
import { CompanyBrandingProvider } from "@/context/CompanyBrandingContext"
import { visibleSettingsTabs } from "@/lib/company-settings-access"
import { cookies } from "next/headers"
import { brandStyleSheet } from "@/lib/brand-colour"
import { ownColour } from "@/lib/page-brand-colour"
import { cashAdvancesInUse } from "@/lib/cash-advances"
import { OwnerService } from "@/lib/services/owner.service"

import { Suspense } from "react"
import DashboardErrorBoundary from "@/components/DashboardErrorBoundary"
import { PageLoading } from "@/components/PageLoading"
import { LiveUpdates } from "@/components/LiveUpdates"

export const dynamic = 'force-dynamic'

// Read once for the page and its tab.
const settingsExposure = cache((companyId: string) => CompanyService.settingsExposure(companyId))

/** The tab of a company's people: its name and icon. The Super Admin's stays Nizmo's, with a company in view or a role previewed too. */
export async function generateMetadata(): Promise<Metadata> {
    const user = (await pageSession())?.user
    if (!user?.companyId || keepsNizmoName(user)) return {}
    const exposure = await settingsExposure(user.companyId)
    return companyTab({ name: user.companyName ?? '', nameAr: user.companyNameAr, logoUrl: user.logoUrl ?? null }, ownColour(user, exposure?.brandColour))
}

export default async function DashboardLayout({
    children,
}: {
    children: React.ReactNode
}) {
    const session = await pageSession()
    // Only a session the server has ended gets here without one: proxy.ts
    // lets nobody into the dashboard without a token. Its cookie is cleared
    // on the way to sign in (lib/session-ended.ts).
    if (!session?.user?.id) {
        redirect(SESSION_ENDED_PATH)
    }

    // Pass user object to Shell (strip sensitive fields if cleaner, but session user is usually safe for client)
    const user = session.user
    // A profile editor can fill the number from another session. Use the server session here
    // because the proxy's signed cookie can still say setup is pending after that write.
    if (employeeMobileSetupPending(user) && !accountRefusal(user)) redirect(EMPLOYEE_MOBILE_PATH)

    // Read per request rather than carried on the session JWT. This layout is
    // already force-dynamic, so it costs one primary-key lookup on a single-row
    // table — and the toggle then takes effect on the very next navigation
    // instead of whenever the token next refreshes, which is what somebody
    // flipping a switch mid-demo expects. It also keeps this out of lib/auth.ts.
    // The same read as the root layout's default brand colour, made once.
    const { showPoweredBy, poweredByName } = await pageSystemSettings()

    // §7.5 rule 1. A Super Admin scoped to one company sees that company's
    // module names, icons and logo; everyone else reads their own session, and
    // a Super Admin on All Companies reads the defaults — rule 2, do not
    // customise a screen that is showing everybody.
    //
    // Read from a cookie rather than from the selection in CompanyContext,
    // because a layout cannot see search params and localStorage does not exist
    // until the client has mounted. Resolved here, once, and handed to the whole
    // tree so nothing below has to ask again and get a different answer.
    //
    // scopedCompanyId does the role check. The cookie is written by the browser
    // and can say anything, so what stops it mattering is that it is ignored for
    // anyone who is not a Super Admin — and a Super Admin can already see every
    // company, so it grants nothing they did not have.
    // cookies() is async since Next 15.
    const cookieStore = await cookies()
    const scopeId = scopedCompanyId(user.role, cookieStore.get(SCOPED_COMPANY_COOKIE)?.value)
    const scopedBranding = scopeId ? await CompanyService.getBranding(scopeId) : null

    // A Settings entry for a company's own people, when the Super Admin shows
    // them any tab and their role lets them see it (ATTENDANCE_PLAN.md §5.2).
    // Read per request, like the mark above, so the switch takes effect on the
    // next navigation. The page's API asks the same question.
    const exposure = user.role !== 'SUPER_ADMIN' && user.companyId ? await settingsExposure(user.companyId) : null
    const showCompanySettings = !!exposure && visibleSettingsTabs(user, exposure).length > 0

    // The company's own brand colour, for its people (UI_PLAN.md §4.6). Drawn
    // here rather than in the root layout, which isn't drawn again when the
    // app moves to another page: moving between the sign-in page and the
    // dashboard draws this layout afresh, so signing out leaves the colour
    // behind and signing in brings it. Null leaves the root layout's default.
    // It comes with the company row read just above, so it costs no read.
    const ownBrand = ownColour(user, exposure?.brandColour)
    // Whether the company uses cash advances, for My cash advance (CLIENTS_PLAN.md §7.5), from the same row.
    const cashAdvances = cashAdvancesInUse(exposure)
    // Whether they're an owner now, for My attendance (LATER_CHANGES_PLAN.md §7.3, PR 428).
    const owner = user.role !== 'SUPER_ADMIN' && !!user.companyId && !!(await OwnerService.of(user.id))

    return (
        <>
        {/* After the root layout's default in the page, so it wins; and before
            the shell, so the shell opens in it. */}
        {ownBrand && <style id="company-brand-colour" dangerouslySetInnerHTML={{ __html: brandStyleSheet(ownBrand) }} />}
        <ManifestLink />
        <CompanyBrandingProvider value={scopedBranding}>
        {/* Who is looking, grants included, for every screen's useCan() on
            its first paint — before the session hook has loaded. */}
        <ViewerProvider viewer={user as any}>
        {/* One connection for the tab, to what its person may hear, and every
            screen in it drawn again as what it shows changes elsewhere, the
            bell's top bar included (REALTIME_PLAN.md). For the company in
            view, so the Super Admin's follows the picker. */}
        <LiveUpdates scope={scopeId}>
        <InstallOfferProvider kept={readInstallCookie(cookieStore.get(INSTALL_COOKIE)?.value)} company={keepsNizmoName(user) ? null : { name: user.companyName ?? '', nameAr: user.companyNameAr, logoUrl: user.logoUrl }} api="/api/install-offer">
        <DashboardShell user={user} showPoweredBy={showPoweredBy} poweredByName={poweredByName} showCompanySettings={showCompanySettings} cashAdvances={cashAdvances} owner={owner}>
            <UserHeartbeat />
            {/* Which list each page was opened from, for its back link. */}
            <ReturnPlaces />
            <DashboardErrorBoundary>
                {/* While the frame waits, the page says it's loading as every
                    page does, in its language (DESIGN.md §5.5, Loading). */}
                <Suspense fallback={<PageLoading />}>
                    {children}
                </Suspense>
            </DashboardErrorBoundary>
        </DashboardShell>
        </InstallOfferProvider>
        </LiveUpdates>
        </ViewerProvider>
        </CompanyBrandingProvider>
        </>
    )
}
