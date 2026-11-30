import type { PrismaClient } from "@prisma/client"
import { VERSION_MAJOR, shortCode, type ReleaseInfo } from "@/lib/version"

/**
 * Recording each production release, and counting it (LATER_CHANGES_PLAN.md
 * §7.27). The first time a production deploy runs, its commit, the day it was
 * built and the version before the dot are kept in `Release`; the number after
 * the dot is how many releases of that version came before it. Nobody types
 * it, and the same one is never counted twice.
 */

type Db = Pick<PrismaClient, "$transaction">

/**
 * The one lock every new release is numbered under (Codex's review on PR
 * 463). Without it, two new releases recorded at once could each count
 * before the other was saved, take the same number, and a later server count
 * one of them differently. Under it, each counts only releases already saved.
 */
export const RELEASE_LOCK = "release:number"

/**
 * Records this release if it's new, and gives its number. The same commit
 * keeps its first row, its day and its number, however often it's asked,
 * even twice at once: the insert does nothing where the commit is there.
 * Two new releases at once are numbered one after the other, under
 * RELEASE_LOCK.
 */
export async function recordRelease(db: Db, r: { sha: string; builtAt: string; major: number }): Promise<ReleaseInfo | null> {
    const code = shortCode(r.sha)
    if (!code) return null
    const rows = await db.$transaction(async tx => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${RELEASE_LOCK}))::text`
        await tx.$executeRaw`
            INSERT INTO "Release" ("sha", "major", "builtAt")
            VALUES (${r.sha}, ${r.major}, ${new Date(r.builtAt)})
            ON CONFLICT ("sha") DO NOTHING`
        return tx.$queryRaw<{ major: number; minor: number; builtAt: Date }[]>`
            SELECT this."major",
                   (SELECT count(*)::int FROM "Release" earlier
                     WHERE earlier."major" = this."major" AND earlier."seq" < this."seq") AS "minor",
                   this."builtAt"
            FROM "Release" this WHERE this."sha" = ${r.sha}`
    })
    const row = rows[0]
    if (!row) return null
    return { kind: "release", major: row.major, minor: row.minor, code, builtAt: new Date(row.builtAt).toISOString() }
}

type Env = { VERCEL_ENV?: string; VERCEL_GIT_COMMIT_SHA?: string; NIZMO_BUILT_AT?: string }

let remembered: Promise<ReleaseInfo | null> | null = null

/**
 * The release this server runs. In production, recorded once and then
 * remembered for as long as the server runs; anywhere else, a preview, which
 * records nothing. Nothing where production's commit or build day can't be
 * read, so no wrong number is shown.
 */
export function currentRelease(env: Env, db: Db, opts: { fresh?: boolean } = {}): Promise<ReleaseInfo | null> {
    const builtAt = env.NIZMO_BUILT_AT && !Number.isNaN(new Date(env.NIZMO_BUILT_AT).getTime()) ? env.NIZMO_BUILT_AT : null
    if (env.VERCEL_ENV !== "production") {
        return Promise.resolve({ kind: "preview", code: shortCode(env.VERCEL_GIT_COMMIT_SHA), builtAt })
    }
    const sha = env.VERCEL_GIT_COMMIT_SHA
    if (!sha || !shortCode(sha) || !builtAt) return Promise.resolve(null)
    if (remembered && !opts.fresh) return remembered
    const asked = recordRelease(db, { sha, builtAt, major: VERSION_MAJOR })
    // A failed read isn't remembered: the next request asks again.
    remembered = asked.catch(() => { remembered = null; return null })
    return remembered
}

/**
 * Whether the version label's dialog shows What's new (§7.27): on unless the
 * Super Admin switches it off in System settings, and on with no settings
 * row at all, as the row's own default is.
 */
export async function whatsNewShown(db: Pick<PrismaClient, "systemSettings">): Promise<boolean> {
    const row = await db.systemSettings.findUnique({ where: { id: "default" }, select: { showWhatsNew: true } })
    return row?.showWhatsNew ?? true
}
