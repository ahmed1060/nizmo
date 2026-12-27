import { afterEach, beforeEach, describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"

/** The files already stored, made smaller (LATER_CHANGES_PLAN.md §7.77, PR 5). */

const KB = 1024, MB = 1024 * KB
const bucket = vi.hoisted(() => ({ files: new Map<string, number>(), used: new Set<string>(), put: [] as { path: string; bytes: number; type: string; upsert: boolean }[], log: [] as unknown[][] }))

vi.mock("@/lib/storage", () => ({
    supabase: {
        storage: {
            from: () => ({
                list: async (folder: string, { search }: { search: string }) => ({
                    data: [...bucket.files].filter(([path]) => path.startsWith(`${folder}/`) && path.includes(search)).map(([path, size]) => ({ name: path.slice(folder.length + 1), metadata: { size } })),
                    error: null,
                }),
                upload: async (path: string, bytes: Uint8Array, options: { contentType: string; upsert: boolean }) => {
                    bucket.put.push({ path, bytes: bytes.length, type: options.contentType, upsert: options.upsert })
                    return { error: null }
                },
            }),
        },
    },
}))
vi.mock("@/lib/services/maintenance.service", () => ({
    MaintenanceService: {
        listAllAssets: async () => [...bucket.files].map(([name, size]) => ({ name, size })),
        collectReferencedPaths: async () => bucket.used,
    },
}))
vi.mock("@/lib/services/audit-log.service", () => ({ AuditLogService: { log: async (...entry: unknown[]) => { bucket.log.push(entry) } } }))

const { fitsInPlace, mayShrink } = await import("@/lib/stored-file-sizes")
const { replaceWithSmaller, storedFilesToShrink } = await import("@/lib/services/stored-file-sizes.service")
const { addedUp, lookAtPdf, reasonsOf, shrinkOne, somePdfs, tryOne } = await import("@/lib/shrink-stored")

const jpeg = (size: number) => { const bytes = new Uint8Array(size); bytes.set([0xff, 0xd8]); bytes.set([0xff, 0xd9], size - 2); return bytes }
const pdf = (size: number) => { const bytes = new Uint8Array(size); bytes.set(new TextEncoder().encode("%PDF-1.7")); bytes.set(new TextEncoder().encode("%%EOF\n"), size - 6); return bytes }

beforeEach(() => { bucket.files.clear(); bucket.used.clear(); bucket.put.length = 0; bucket.log.length = 0 })
afterEach(() => { vi.unstubAllGlobals() })

describe("which stored files are tried", () => {
    it("photos and PDFs people attached, over 300 KB", () => {
        for (const path of ["c1/misc/1-a.jpg", "c1/records/1-a.PDF", "c1/receipts/1-a.jpeg", "c1/cash-advances/1-a.jpg"]) expect(mayShrink({ path, size: MB }), path).toBe(true)
        for (const path of ["c1/logos/1-a.jpg", "c1/avatars/1-a.jpg", "templates/a.pdf", "c1/misc/1-a.png", "c1/misc/1-a.docx", "c1/misc/x/1-a.jpg", "../misc/1-a.jpg", "c1/misc/.jpg"]) expect(mayShrink({ path, size: MB }), path).toBe(false)
        expect(mayShrink({ path: "c1/misc/1-a.jpg", size: 300 * KB })).toBe(false)
    })

    it("that something still uses, the largest first", async () => {
        bucket.files.set("c1/misc/1-a.jpg", MB).set("c1/records/2-b.pdf", 3 * MB).set("c1/misc/3-unused.jpg", 2 * MB).set("c1/logos/4-c.jpg", MB)
        bucket.used = new Set(["c1/misc/1-a.jpg", "c1/records/2-b.pdf", "c1/logos/4-c.jpg"])
        expect(await storedFilesToShrink()).toEqual({
            files: [{ path: "c1/records/2-b.pdf", size: 3 * MB }, { path: "c1/misc/1-a.jpg", size: MB }],
            total: { files: 4, bytes: 7 * MB },
        })
    })
})

describe("a smaller one in a stored file's place", () => {
    it("is of its kind, whole, and a tenth smaller at least", () => {
        expect(fitsInPlace("c1/misc/a.jpg", MB, jpeg(400 * KB))).toBe(true)
        expect(fitsInPlace("c1/misc/a.pdf", MB, pdf(400 * KB))).toBe(true)
        expect(fitsInPlace("c1/misc/a.jpg", MB, pdf(400 * KB))).toBe(false)
        expect(fitsInPlace("c1/misc/a.pdf", MB, jpeg(400 * KB))).toBe(false)
        expect(fitsInPlace("c1/misc/a.jpg", MB, jpeg(400 * KB).slice(0, 300 * KB))).toBe(false)
        expect(fitsInPlace("c1/misc/a.pdf", MB, pdf(400 * KB).slice(0, 300 * KB))).toBe(false)
        expect(fitsInPlace("c1/misc/a.jpg", MB, jpeg(1000 * KB))).toBe(false)
        expect(fitsInPlace("c1/misc/a.jpg", MB, new Uint8Array())).toBe(false)
    })

    it("takes its address, and says so in the audit log", async () => {
        bucket.files.set("c1/misc/1-a.jpg", MB)
        await replaceWithSmaller("sa1", "c1/misc/1-a.jpg", MB, jpeg(400 * KB))
        expect(bucket.put).toEqual([{ path: "c1/misc/1-a.jpg", bytes: 400 * KB, type: "image/jpeg", upsert: true }])
        expect(bucket.log).toEqual([["SHRINK_STORED_FILE", "SYSTEM", "MAINTENANCE", { superAdminId: "sa1", details: { file: "c1/misc/1-a.jpg", bytesBefore: MB, bytesAfter: 400 * KB } }]])
    })

    it("is refused where the file changed or went since, or isn't one to touch", async () => {
        bucket.files.set("c1/misc/1-a.jpg", MB + 1).set("c1/logos/1-a.jpg", MB)
        await expect(replaceWithSmaller("sa1", "c1/misc/1-a.jpg", MB, jpeg(400 * KB))).rejects.toThrow("STORED_FILE_CHANGED")
        await expect(replaceWithSmaller("sa1", "c1/misc/2-gone.jpg", MB, jpeg(400 * KB))).rejects.toThrow("STORED_FILE_CHANGED")
        for (const path of ["c1/logos/1-a.jpg", "c1/misc/a b.jpg", "c1/../1-a.jpg"]) await expect(replaceWithSmaller("sa1", path, MB, jpeg(400 * KB)), path).rejects.toThrow("STORED_FILE_INVALID")
        expect(bucket.put).toEqual([])
        expect(bucket.log).toEqual([])
    })

    it("only by a Super Admin, with an authenticator code", () => {
        const route = readFileSync("app/api/admin/stored-files/route.ts", "utf8")
        expect(route.match(/if \(session\.user\.role !== "SUPER_ADMIN"\) return ApiResponse\.forbidden\(\)/g)).toHaveLength(2)
        expect(route.indexOf("await assertRecentStepUp(session)")).toBeGreaterThan(route.indexOf("export const PUT"))
        expect(route.indexOf("await assertRecentStepUp(session)")).toBeLessThan(route.indexOf("replaceWithSmaller(session"))
        expect(readFileSync("app/api/admin/stored-files/[...path]/route.ts", "utf8")).toContain('session.user.role !== "SUPER_ADMIN" || ')
    })
})

describe("a trial, in the browser", () => {
    it("sends nothing: it only opens each file", async () => {
        const asked: unknown[][] = []
        vi.stubGlobal("fetch", async (...call: unknown[]) => { asked.push(call); return new Response(new Uint8Array(200 * KB)) })
        expect(await tryOne({ path: "c1/misc/1-a.jpg", size: MB })).toEqual({ path: "c1/misc/1-a.jpg", size: 200 * KB, after: 200 * KB })
        expect(asked).toEqual([["/api/admin/stored-files/c1/misc/1-a.jpg", { cache: "no-store" }]])
        vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }))
        expect(await tryOne({ path: "c1/misc/1-a.jpg", size: MB })).toEqual({ path: "c1/misc/1-a.jpg", size: MB, after: null })
    })

    it("adds up what would become smaller, by kind", () => {
        const sums = addedUp([
            { path: "c1/misc/1.jpg", size: 1000, after: 200 }, { path: "c1/misc/2.pdf", size: 3000, after: 1000 }, { path: "c1/misc/3.pdf", size: 1000, after: 1000 },
            { path: "c1/misc/4.jpg", size: 1000, after: 950 }, { path: "c1/misc/5.pdf", size: 1000, after: null },
        ])
        expect(sums.smaller.map(f => f.path)).toEqual(["c1/misc/1.jpg", "c1/misc/2.pdf"])
        expect([sums.saved, sums.unread]).toEqual([2800, 1])
        expect(sums.photos).toEqual({ files: 1, before: 1000, after: 200 })
        expect(sums.pdfs).toEqual({ files: 1, before: 3000, after: 1000 })
    })

    it("a file that would stay as it is isn't sent", async () => {
        const asked: string[] = []
        vi.stubGlobal("fetch", async (url: string) => { asked.push(url); return new Response(new Uint8Array(200 * KB)) })
        expect(await shrinkOne({ path: "c1/misc/1-a.jpg", size: MB })).toBeNull()
        expect(asked).toEqual(["/api/admin/stored-files/c1/misc/1-a.jpg"])
    })
})

describe("why PDFs stay as they are", () => {
    const list = Array.from({ length: 1000 }, (_, i) => ({ path: `c1/records/${i}.${i % 2 ? "pdf" : "jpg"}`, size: (1000 - i) * KB }))

    it("is asked of some of them, from the largest to the smallest", () => {
        const some = somePdfs(list)
        expect(some).toHaveLength(100)
        expect(new Set(some.map(f => f.path)).size).toBe(100)
        expect(some.every(f => f.path.endsWith(".pdf"))).toBe(true)
        expect([some[0].path, some[99].path]).toEqual(["c1/records/5.pdf", "c1/records/995.pdf"])
        expect(somePdfs(list.slice(0, 10)).map(f => f.path)).toEqual([1, 3, 5, 7, 9].map(i => `c1/records/${i}.pdf`))
        expect(somePdfs([])).toEqual([])
    })

    it("sends nothing: it only opens each", async () => {
        const asked: unknown[][] = []
        const locked = new TextEncoder().encode("%PDF-1.7 trailer << /Encrypt 5 0 R >>")
        vi.stubGlobal("fetch", async (...call: unknown[]) => { asked.push(call); return new Response(locked) })
        expect(await lookAtPdf({ path: "c1/misc/1-a.pdf", size: MB })).toEqual({ path: "c1/misc/1-a.pdf", size: locked.length, stays: "signed" })
        expect(asked).toEqual([["/api/admin/stored-files/c1/misc/1-a.pdf", { cache: "no-store" }]])
        vi.stubGlobal("fetch", async () => new Response("not a PDF"))
        expect((await lookAtPdf({ path: "c1/misc/1-a.pdf", size: MB })).stays).toBe("not_understood")
        vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }))
        expect(await lookAtPdf({ path: "c1/misc/1-a.pdf", size: MB })).toEqual({ path: "c1/misc/1-a.pdf", size: MB, stays: "unread" })
    })

    it("is added up by reason, the one that holds the most first", () => {
        const file = (size: number, stays: Parameters<typeof reasonsOf>[0][number]["stays"]) => ({ path: "c1/misc/a.pdf", size, stays })
        expect(reasonsOf([file(10, "text"), file(50, "grey"), file(15, "text"), file(5, null)])).toEqual([
            { stays: "grey", files: 1, bytes: 50 }, { stays: "text", files: 2, bytes: 25 }, { stays: null, files: 1, bytes: 5 },
        ])
        expect(reasonsOf([])).toEqual([])
    })
})
