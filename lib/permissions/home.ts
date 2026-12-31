import { PERMISSIONS, changesOnLockedRole, isHomeSection, type Permission, type Scope } from "./catalogue"
import { grantFor, type Actor } from "./can"
import { decodeGrants, encodeGrants, type Grants } from "./grants"
import { WIDTH } from "./grant-rules"

/**
 * What a role's Home shows (LATER_CHANGES_PLAN.md §7.74): each section a
 * permission of its own, `dashboard.*`, held at the scope it counts at, so a
 * company picks it for any role, a new one too, and no role's name decides.
 *
 * A section opens nothing. It shows the narrower of the scope picked and what
 * the person's own permissions let them see, and with none of those, what's
 * theirs alone or nothing. So nobody sees on Home what they can't see on the
 * page a number opens.
 */
export type HomeSection = Extract<Permission, `dashboard.${string}`>

export const HOME_SECTIONS = (Object.keys(PERMISSIONS) as Permission[]).filter(isHomeSection)

/** The scope someone's Home shows a section at, or null for one it doesn't show. The Super Admin's is the company's. */
export function homeScope(viewer: Actor, section: HomeSection): Scope | null {
    const scope = grantFor(viewer, section)
    return scope === "ALL" ? "COMPANY" : scope
}

/**
 * Someone as a section picked at `scope` counts for: for the team, what they
 * hold for the whole company reaches their team alone, and what's only ever
 * the company's isn't there. For counting only, never for deciding what they may do.
 */
export function seenAt<V extends Actor>(viewer: V, scope: Scope): V {
    if (scope === "COMPANY" || viewer.role === "SUPER_ADMIN") return viewer
    const held = decodeGrants(viewer.grants)
    const narrowed: Grants = {}
    for (const [permission, at] of Object.entries(held) as [Permission, Scope][]) {
        if (WIDTH[at] <= WIDTH[scope]) narrowed[permission] = at
        else if ((PERMISSIONS[permission].scopes as readonly Scope[]).includes(scope)) narrowed[permission] = scope
    }
    return { ...viewer, grants: encodeGrants(narrowed) }
}

/** The permissions whose reach a section's others are seen by: the first is the one the role editor names. */
const SEEN_BY: Partial<Record<HomeSection, readonly Permission[]>> = {
    "dashboard.overdue": ["tasks.view", "obligations.view"],
    "dashboard.records": ["records.view"],
    "dashboard.attendance": ["attendance.view_team"],
    "dashboard.top_performers": ["employees.view_appraisal"],
    "dashboard.task_status": ["tasks.view"],
    "dashboard.pay": ["salary.view"],
}

export type HomeLimit = {
    /** The scopes that would show nothing more, as the role doesn't see that far. */
    closed: Scope[]
    /** The permission that would open them, and whether the role holds it for its team already. */
    needs: Permission
    held: boolean
}

/**
 * Which of a section's scopes a role's other permissions don't reach yet, for
 * the role editor to grey and say why. Null for one open at all of them.
 *
 * The top performers at the company's scope is never closed: a company may
 * show them to everyone, whoever sees the rest (§7.38).
 */
export function homeLimit(grants: Grants, section: HomeSection): HomeLimit | null {
    const by = SEEN_BY[section]
    if (!by) return null
    const reach = Math.max(WIDTH.OWN, ...by.map(p => (grants[p] ? WIDTH[grants[p]!] : 0)))
    const closed = (PERMISSIONS[section].scopes as readonly Scope[])
        .filter(s => WIDTH[s] > reach && !(section === "dashboard.top_performers" && s === "COMPANY"))
    return closed.length ? { closed, needs: by[0], held: !!grants[by[0]] } : null
}

/** The widest scope a section can be picked at now, or null for one with none open. */
export function widestOpen(grants: Grants, section: HomeSection): Scope | null {
    const closed = homeLimit(grants, section)?.closed ?? []
    return (PERMISSIONS[section].scopes as readonly Scope[]).filter(s => !closed.includes(s)).at(-1) ?? null
}

/** What a new role starts with: each section that has one's own things in it, for oneself. */
export const NEW_ROLE_HOME: Grants = Object.fromEntries(
    HOME_SECTIONS.filter(s => (PERMISSIONS[s].scopes as readonly Scope[]).includes("OWN")).map(s => [s, "OWN" as Scope]),
) as Grants

/** Whether a role's Home would show any section at all. */
export const showsHome = (grants: Grants): boolean => HOME_SECTIONS.some(s => grants[s])

/** One set of grants with what may change on the locked Admin role taken from another (role.service.ts). */
export function withLockedChanges(grants: Grants, wanted: Grants): Grants {
    const of = (from: Grants, changes: boolean) => Object.entries(from).filter(([p]) => changesOnLockedRole(p) === changes)
    return Object.fromEntries([...of(grants, false), ...of(wanted, true)]) as Grants
}

/** One set of grants with another's Home. */
export function withHomeOf(grants: Grants, home: Grants): Grants {
    const of = (from: Grants, wanted: boolean) => Object.entries(from).filter(([p]) => isHomeSection(p) === wanted)
    return Object.fromEntries([...of(grants, false), ...of(home, true)]) as Grants
}
