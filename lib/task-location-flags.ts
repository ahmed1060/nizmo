import type { NetworkFound } from "./network-lookup"

/**
 * What each check says of a location sent from a task (LATER_CHANGES_PLAN.md
 * §7.83): fine, flagged, or no data. One rule, for the Super Admin's page and
 * for the one mark on the task's page. No imports that run: it's in the
 * browser as well as on the server.
 */

/** The checks, in the order they're shown. */
export const LOCATION_CHECKS = ["repeated", "accuracy", "vpn", "simulated", "app"] as const
export type LocationCheck = (typeof LOCATION_CHECKS)[number]
/** What the list can be narrowed to: one check's flagged, or those with none. */
export const LOCATION_SHOWS = [...LOCATION_CHECKS, "none"] as const
export type LocationShow = (typeof LOCATION_SHOWS)[number]

/**
 * A reading closer than this, in metres, isn't a phone's: the best give 2 to 5
 * metres, and the finest of the live ones was 2.54, beside one of 0.01.
 */
export const LEAST_ACCURACY_METERS = 1

/** TaskLocationSign.browserSigns: what was found once the location was saved. */
export type LocationFindings = {
    /** The same coordinates and accuracy, digit for digit, as an earlier location of theirs on another day. */
    repeated: boolean
    /** That earlier one: its row, and its time should the row be gone with its task. */
    repeatOf: { id: string; at: string } | null
    /** Apart from `network`, so that the list can be narrowed to it. */
    vpn: boolean
    network: NetworkFound
    /** As it was sent, kept though its sender takes the location off the task. */
    place: string | null
    verdict: string | null
    /** How far it was from the task's place, in metres. */
    meters: number | null
    /** The phone's model, when it's one registered for attendance. */
    phone: string | null
}

/** Why Google or Apple didn't vouch for the app, where that says nothing of the app: nobody could be asked. */
export const PROOF_NOT_ASKED = ["UNAVAILABLE", "NOT_CONFIGURED"]

export type LocationSigns = {
    platform: "ANDROID" | "IOS" | null
    mocked: boolean | null
    verified: boolean | null
    proofReason: string | null
    accuracyMeters: number | null
    findings: LocationFindings | null
}

/**
 * FINE, FLAGGED, or why neither: NOT_FOR_IT, a browser's location has no phone
 * or app to check; FAILED, it was asked and there was no answer; NO_DATA, it
 * wasn't asked, or the location didn't say.
 */
export type CheckState = "FINE" | "FLAGGED" | "NOT_FOR_IT" | "FAILED" | "NO_DATA"

export function checkState(check: LocationCheck, s: LocationSigns): CheckState {
    const flagged = (bad: boolean): CheckState => bad ? "FLAGGED" : "FINE"
    switch (check) {
        case "repeated": return s.findings ? flagged(s.findings.repeated) : "NO_DATA"
        case "accuracy": return s.accuracyMeters === null ? "NO_DATA" : flagged(s.accuracyMeters < LEAST_ACCURACY_METERS)
        case "vpn": {
            const network = s.findings?.network
            return !network ? "NO_DATA" : "failed" in network ? "FAILED" : flagged(network.vpn)
        }
        case "simulated": return !s.platform ? "NOT_FOR_IT" : s.mocked === null ? "NO_DATA" : flagged(s.mocked)
        case "app":
            if (!s.platform) return "NOT_FOR_IT"
            if (s.verified === null) return "NO_DATA"
            return !s.verified && PROOF_NOT_ASKED.includes(s.proofReason ?? "") ? "FAILED" : flagged(!s.verified)
    }
}

/** The one mark beside a location on its task's page. */
export type LocationMark = "FLAGGED" | "FINE" | "NO_DATA"

/** Flagged when any check flagged it; no data until the checks that run after it's saved have. */
export function locationMark(s: LocationSigns): LocationMark {
    if (LOCATION_CHECKS.some(check => checkState(check, s) === "FLAGGED")) return "FLAGGED"
    return s.findings ? "FINE" : "NO_DATA"
}

/** A location on the Super Admin's page, as its route sends it. */
export type ListedLocation = LocationSigns & {
    id: string
    sentAt: string
    latitude: number | null
    longitude: number | null
    ip: string | null
    place: string | null
    verdict: string | null
    user: { firstName: string; lastName: string; firstNameAr: string | null; lastNameAr: string | null }
    company: { name: string; nameAr: string | null }
    task: { id: string; title: string }
    /** The location it repeats: its task is none once that's deleted. */
    repeats: { at: string; task: { id: string; title: string } | null } | null
}

export type LocationsListed = {
    data: ListedLocation[]
    total: number
    page: number
    totalPages: number
    /** How many each check flagged, and how many none did, in the company picked or in any. */
    counts: Record<LocationShow, number>
    /** None sent yet, in the company picked or in any. */
    none: boolean
}
