import type { ClientAccountant } from "./client-accountant"

/** One of a client's people at the company, in English and in Arabic where they have it. */
export type TeamMember = { id: string; name: string; nameAr: string | null }

/** Who's on a client (CLIENTS_PLAN.md §9.2), as its page shows them. */
export type ClientTeam = {
    accountant: ClientAccountant
    /** The others who work on it, in the order they were added. */
    staff: TeamMember[]
    /** Whether its company's package has the client portal, whose people the accountant answers. */
    portal: boolean
}

/** How many are added at once. */
export const STAFF_AT_ONCE = 200
