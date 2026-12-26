import { describe, it, expect } from "vitest"
import { pickExtra, teamFilter } from "@/components/filters/extra-filters"
import type { ExtraFilter } from "@/components/locations/usePlaceFilters"

/**
 * The client, location and saved name filters as the filter bar's selects
 * (components/filters): picking one clears any that follows it and no
 * longer offers its own pick, as EmployeeFilter's panel did.
 */
const places: Record<string, { value: string; label: string }[]> = {
    acme: [{ value: "", label: "All locations" }, { value: "gate", label: "Main gate" }],
    zeta: [{ value: "", label: "All locations" }, { value: "dock", label: "Dock" }],
}
const filters = (hidden = false): ExtraFilter[] => [
    { key: "clientId", label: "Client", value: "acme", options: [{ value: "", label: "All clients" }, { value: "acme", label: "Acme" }, { value: "zeta", label: "Zeta" }] },
    { key: "locationId", label: "Location", value: "gate", options: picked => places[picked.clientId] ?? [{ value: "", label: "All locations" }], hidden },
]

describe("picking a filter", () => {
    it("clears a location of another client", () => {
        expect(pickExtra(filters(), { clientId: "acme", locationId: "gate" }, "clientId", "zeta")).toEqual({ clientId: "zeta", locationId: "" })
    })

    it("keeps one still offered", () => {
        expect(pickExtra(filters(), { clientId: "acme", locationId: "gate" }, "clientId", "acme")).toEqual({ clientId: "acme", locationId: "gate" })
    })

    it("keeps a hidden one, set by a shared link, until Reset", () => {
        expect(pickExtra(filters(true), { clientId: "acme", locationId: "gate" }, "clientId", "zeta")).toEqual({ clientId: "zeta", locationId: "gate" })
    })
})

describe("a company's list narrowed to one's team by a number on Home (§7.74)", () => {
    it("says so, and goes back to everyone's when that's picked", () => {
        const [whose] = teamFilter("team", "Whose tasks", "All employees", "My team's tasks")
        expect(whose).toEqual({ key: "view", label: "Whose tasks", value: "team", options: [{ value: "", label: "All employees" }, { value: "team", label: "My team's tasks" }] })
        expect(pickExtra([whose, ...filters()], { view: "team", clientId: "acme", locationId: "gate" }, "view", "")).toEqual({ view: "", clientId: "acme", locationId: "gate" })
        // Another filter's pick keeps it.
        expect(pickExtra([whose, ...filters()], { view: "team", clientId: "", locationId: "" }, "clientId", "acme").view).toBe("team")
    })

    it("isn't there while the list isn't narrowed", () => {
        expect(teamFilter(null, "Whose tasks", "All employees", "My team's tasks")).toEqual([])
    })
})
