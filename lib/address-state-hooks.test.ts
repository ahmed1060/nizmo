import { describe, it, expect, vi } from "vitest"
import { act, createContext, createElement as h, startTransition, useContext, useEffect, useState } from "react"

/**
 * A list's page, search and filters kept in its address
 * (components/filters/useAddressState.ts), run by React itself. The browser's
 * address and history, and the element React draws into, are stand-ins: the
 * list here draws nothing, and an address written in place reaches
 * useSearchParams a moment later, as Next's router has it.
 */

const Address = createContext("")
vi.mock("next/navigation", () => ({
    useSearchParams: () => new URLSearchParams(useContext(Address)),
    useRouter: () => ({ push: () => {} }),
}))

const location = { pathname: "/dashboard/clients", search: "" }
let reach: (search: string) => void = () => {}
let written = 0
/** Another address of the same page, once it's landed: a link followed, or Back. */
const arrive = (search: string) => {
    location.search = search
    startTransition(() => reach(search))
}
const nothing = () => {}
const element = { nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", addEventListener: nothing, removeEventListener: nothing, textContent: "" }
const page = { nodeType: 9, addEventListener: nothing, removeEventListener: nothing, activeElement: null, documentElement: element }
Object.assign(element, { ownerDocument: page })
Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    HTMLIFrameElement: class {},
    document: page,
    window: Object.assign(globalThis, {
        location,
        history: {
            replaceState: (_data: unknown, _unused: string, url: string) => {
                written++
                arrive(new URL(url, "https://nizmo.test").search)
            },
        },
        addEventListener: nothing,
        removeEventListener: nothing,
    }),
})
Object.assign(page, { defaultView: globalThis })

const { createRoot } = await import("react-dom/client")
const { useAddressFlag, useAddressPage, useAddressSearch, useAddressState } = await import("@/components/filters/useAddressState")
const { GIVE_UP_MS, startsLeaving } = await import("./navigation-progress")
const { useCompanyChange } = await import("./useCompanyChange")
const { renderToString } = await import("react-dom/server")

function useList() {
    const [page, setPage] = useAddressPage()
    const [status, setStatus] = useAddressState<"due" | "all">("status", "due", raw => raw === "all")
    const [archived, setArchived] = useAddressFlag("archived")
    return { page, setPage, status, setStatus, archived, setArchived, ...useAddressSearch("search", setPage) }
}
let list!: ReturnType<typeof useList>
function List() {
    const now = useList()
    useEffect(() => { list = now })
    return null
}
function App() {
    const [search, setSearch] = useState(location.search)
    useEffect(() => { reach = setSearch }, [])
    return h(Address.Provider, { value: search }, h(List))
}
const shown = () => ({ page: list.page, status: list.status, archived: list.archived, query: list.query, search: list.search })
const typingPaused = () => act(async () => { await new Promise(done => setTimeout(done, 450)) })

let root!: ReturnType<typeof createRoot>

describe("a list kept in its address", () => {
    it("opens as its address says, writes what's picked in place, and follows an address it didn't make", async () => {
        location.search = "?tab=charges&page=3&status=all&search=pump"
        root = createRoot(element as unknown as Element)
        await act(async () => { root.render(h(App)) })
        expect(shown()).toEqual({ page: 3, status: "all", archived: false, query: "pump", search: "pump" })
        expect(written).toBe(0)

        // A page and two filters, the rest of the address as it was.
        await act(async () => { list.setPage(4) })
        expect(list.page).toBe(4)
        expect(location.search).toBe("?tab=charges&page=4&status=all&search=pump")
        await act(async () => { list.setStatus("due"); list.setArchived(true); list.setPage(1) })
        expect(shown()).toMatchObject({ page: 1, status: "due", archived: true })
        expect(location.search).toBe("?tab=charges&search=pump&archived=1")

        // The search once typing pauses, from the first page.
        await act(async () => { list.setPage(was => was + 1) })
        await act(async () => { list.setQuery("pumps") })
        expect(shown()).toMatchObject({ page: 2, query: "pumps", search: "pump" })
        await typingPaused()
        expect(shown()).toMatchObject({ page: 1, query: "pumps", search: "pumps" })
        expect(location.search).toBe("?tab=charges&search=pumps&archived=1")

        // The side bar's link to the list: as it opens, the search field empty too, and nothing written over it.
        const before = written
        await act(async () => { arrive("") })
        await typingPaused()
        expect(shown()).toEqual({ page: 1, status: "due", archived: false, query: "", search: "" })
        expect(written).toBe(before)

        // Back to where it was: its page kept, not sent to the first by its search coming back.
        await act(async () => { arrive("?page=5&search=valve") })
        await typingPaused()
        expect(shown()).toMatchObject({ page: 5, query: "valve", search: "valve" })
        expect(location.search).toBe("?page=5&search=valve")

        // Reset empties the field with the rest.
        await act(async () => { list.clearSearch(); list.setPage(1) })
        await typingPaused()
        expect(shown()).toMatchObject({ page: 1, query: "", search: "" })
        expect(location.search).toBe("")
    })

    it("leaves the address alone while a link pressed is on its way, and writes once another address of the list lands", async () => {
        startsLeaving({ pathname: location.pathname, search: location.search })
        const before = written
        await act(async () => { list.setPage(2) })
        expect(list.page).toBe(2)
        expect(written).toBe(before)
        await act(async () => { arrive("?company=Nile") })
        expect(list.page).toBe(2)
        expect(location.search).toBe("?company=Nile&page=2")
    })

    it("writes by itself once a link that came to nothing is given up on (Codex on PR 589)", async () => {
        startsLeaving({ pathname: location.pathname, search: location.search }, Date.now() - GIVE_UP_MS + 100)
        await act(async () => { list.setPage(3) })
        expect(location.search).toBe("?company=Nile&page=2")
        await typingPaused()
        expect(location.search).toBe("?company=Nile&page=3")
    })
})

describe("a list and the company in view", () => {
    let pick: (company: string | null) => void = () => {}
    let page = 0
    function Scoped({ arrives }: { arrives?: string }) {
        const [company, setCompany] = useState<string | null>(null)
        const [asked, setAsked] = useState(3)
        // As the company picked before arrives, once the page is loaded.
        if (arrives && company !== arrives) setCompany(arrives)
        useCompanyChange(company, () => setAsked(1))
        useEffect(() => { pick = setCompany; page = asked }, [asked])
        return arrives ? h("span", null, `${company} page ${asked}`) : null
    }

    it("goes to the first page of another company picked", async () => {
        await act(async () => { root.render(h(Scoped)) })
        expect(page).toBe(3)
        await act(async () => { pick("c2") })
        expect(page).toBe(1)
    })

    it("keeps the address's page when the page is loaded afresh and the company picked before arrives", () => {
        expect(renderToString(h(Scoped, { arrives: "c2" }))).toContain("c2 page 3")
    })
})
