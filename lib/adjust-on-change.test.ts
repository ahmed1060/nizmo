import { describe, it, expect } from "vitest"
import { createElement, useState } from "react"
import { renderToString } from "react-dom/server"
import { readFileSync } from "node:fs"
import { stripComments } from "./strip-comments"
import { useAdjustOnChange } from "./useAdjustOnChange"

/**
 * useAdjustOnChange, and the screens that go back to page 1 as what they list changes.
 *
 * Server rendering runs no effects but does replay a component that sets
 * state while rendering, which is exactly the path this hook relies on. A
 * probe that moves its own value once during render shows both halves: the
 * first render does not adjust, the change does, once, and it settles.
 */

function Probe({ moveTo }: { moveTo: number | null }) {
    const [value, setValue] = useState(0)
    const [adjustments, setAdjustments] = useState(0)
    if (moveTo !== null && value !== moveTo) setValue(moveTo)
    useAdjustOnChange([value], () => setAdjustments(n => n + 1))
    return createElement("span", null, `value=${value} adjustments=${adjustments}`)
}

describe("useAdjustOnChange", () => {
    it("does nothing on the first render", () => {
        expect(renderToString(createElement(Probe, { moveTo: null }))).toContain("value=0 adjustments=0")
    })

    it("adjusts once, in the same pass, when the value changes", () => {
        // Before anything is committed: the output already reflects both the
        // new value and the adjustment, with no intermediate pass shown.
        expect(renderToString(createElement(Probe, { moveTo: 5 }))).toContain("value=5 adjustments=1")
    })
})

describe("list screens reset to page 1 during render, not in an effect", () => {
    // The effect version fetched the old page of the new results first and
    // page 1 second; if those answered out of order the list and the pager
    // disagreed.
    const SCREENS = [
        "app/(dashboard)/dashboard/all-users/page.tsx",
    ]
    for (const path of SCREENS) {
        it(path, () => {
            const src = stripComments(readFileSync(path, "utf8"))
            // With the choice itself, in the same render: the status, the company and the search (useAddressSearch).
            expect(src).toContain("setStatus(next ?? ''); setPage(1)")
            expect(src).toContain("setCompanyId(v); setPage(1)")
            expect(src).toContain("useAddressSearch('search', setPage)")
            expect(src).not.toMatch(/useEffect\(\(\)\s*=>\s*\{?\s*setPage\(1\)/)
        })
    }
})
