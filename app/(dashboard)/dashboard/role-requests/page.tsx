import { redirect } from "next/navigation"

/**
 * Role requests are asked for on a person's profile and decided on the one
 * Requests page now (UI_PLAN.md §2.3, part 5b): an old link here lands on
 * them there, with the request it picked out. The page decides the tab:
 * those one asked for on Mine, the rest under To review. This page's other
 * two tabs, asking the Super Admin to change a role and access reviews, went
 * to Roles and access (decided on 2026-10-31), which left the app on
 * 2026-12-14 (LATER_CHANGES_PLAN.md §7.59): a link to either opens the home
 * page.
 */
export default async function RoleRequestsPage(props: { searchParams: Promise<{ tab?: string; highlight?: string }> }) {
    const { tab, highlight } = await props.searchParams
    const picked: Record<string, string> = highlight ? { highlight } : {}
    if (tab === 'changes' || tab === 'reviews') redirect('/dashboard')
    redirect(`/dashboard/requests?${new URLSearchParams({ kind: 'role', ...picked })}`)
}
