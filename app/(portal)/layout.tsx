import { cache } from "react"
import type { Metadata } from "next"
import { cookies } from "next/headers"
import DashboardErrorBoundary from "@/components/DashboardErrorBoundary"
import { PortalTabs } from "@/components/portal/PortalTabs"
import { clientHasNotices } from "@/lib/services/tax-notice.service"
import { statementsEnabled } from "@/lib/services/client-statement.service"
import { prisma } from "@/lib/prisma"
import { PortalTopBar } from "@/components/portal/PortalTopBar"
import { PortalTitle } from "@/components/portal/PortalTitle"
import { ManifestLink } from "@/components/ManifestLink"
import { InstallBar, InstallOfferProvider } from "@/components/install/InstallOffer"
import { INSTALL_COOKIE, readInstallCookie } from "@/lib/install-offer"
import { keepsNizmoName } from "@/lib/company-scope"
import { companyTab } from "@/lib/company-tab"
import { brandStyleSheet } from "@/lib/brand-colour"
import { portalCompanyFrame, portalFrame } from "@/lib/client-portal-frame"
import { readPortalPageViewer, readPortalSession } from "@/lib/portal-page-viewer"
import { ClientPortalPreviewNote } from "@/components/portal/ClientPortalPreviewNote"

export const dynamic = 'force-dynamic'

/** Whose page it is, whether as a preview, and its company's frame: read once for the page and its tab. */
const readArea = cache(async () => {
    const viewer = (await readPortalSession())?.user
    const portalViewer = await readPortalPageViewer()
    const preview = portalViewer?.previewId ? portalViewer : null
    const frame = preview ? await portalCompanyFrame(preview.companyId) : await portalFrame(viewer)
    // The Super Admin's own tab stays Nizmo's, in a preview too.
    return { viewer, portalViewer, preview, frame, tab: keepsNizmoName(viewer) ? null : frame?.company ?? null }
})

/** The tab of a client's people: the name and icon of the office they deal with. */
export async function generateMetadata(): Promise<Metadata> {
    const { frame, tab } = await readArea()
    return companyTab(tab, frame?.brand ?? null, frame?.logoPath)
}

/**
 * The client's area (DESIGN.md §5.5; CLIENT_PORTAL_PLAN.md §5.3, §6): where
 * one of a client's people lands after signing in. None of the company's
 * app's frame: a top bar alone, with the company's mark and name, the
 * language switch and the account menu (PR 334), over pages up to 1180px
 * wide and centred, on the page colour, all in the company's brand colour.
 * proxy.ts keeps everyone else out, and a client account in (PR 331); a page
 * sends on anyone else who gets here, so they're drawn no top bar.
 */
export default async function PortalLayout({ children }: { children: React.ReactNode }) {
    const { viewer, portalViewer, preview, frame, tab } = await readArea()
    const pendingSetup = !!viewer?.clientMfaRequired && !viewer.mfaEnabled
    const showTabs = preview || (!pendingSetup && (frame && viewer?.companyId && await statementsEnabled(prisma, viewer.companyId)))
    const fromAuthority = !!showTabs && !!portalViewer && await clientHasNotices(portalViewer)

    const area = (
        <div className="ui-portal">
            {frame && viewer && (
                <PortalTopBar notificationAccountId={preview ? `preview:${preview.clientId}:${preview.previewUntil}` : showTabs ? viewer.id : undefined}
                    preview={!!preview} pendingSetup={pendingSetup} company={frame.company} person={{ name: viewer.name ?? '', client: preview?.clientName ?? viewer.clientName ?? '', clientAr: preview ? preview.clientNameAr : viewer.clientNameAr }} />
            )}
            {showTabs && <PortalTabs fromAuthority={fromAuthority} />}
            <DashboardErrorBoundary standalone>
                <main id="main-content" tabIndex={-1} className="ui-portal-page">
                    {preview && <ClientPortalPreviewNote key={preview.previewId} previewId={preview.previewId} clientId={preview.clientId} clientName={preview.clientName} clientNameAr={preview.clientNameAr} until={preview.previewUntil} />}
                    {!pendingSetup && <InstallBar page="/portal" />}
                    {children}
                </main>
            </DashboardErrorBoundary>
        </div>
    )

    return (
        <>
            {/* After the root layout's default in the page, so it wins, as the
                dashboard layout draws a company's own colour (lib/page-brand-colour.ts).
                Moving between the sign-in page and the area draws this layout
                afresh, so signing out leaves the colour behind. */}
            {frame?.brand && <style id="company-brand-colour" dangerouslySetInnerHTML={{ __html: brandStyleSheet(frame.brand) }} />}
            <ManifestLink />
            <PortalTitle company={tab} />
            {/* Offered to a client's people alone: not to an office looking at the area as one. */}
            {preview || !frame ? area : <InstallOfferProvider kept={readInstallCookie((await cookies()).get(INSTALL_COOKIE)?.value)} company={tab} api="/api/portal/install-offer">{area}</InstallOfferProvider>}
        </>
    )
}
