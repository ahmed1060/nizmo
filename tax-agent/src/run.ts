import type { Logger } from "../../agent/src/sync"
import { ApiError, type Failed, type NizmoApi } from "./api"
import { inParts } from "./parts"
import { PortalProblem, type ClientRead } from "./portal"
import { cairoDay } from "./sections"
import type { Login, Vault } from "./vault"

/**
 * One run: every client on this computer, read on the portal and sent to
 * Nizmo as soon as it's read, one at a time; then the run's end, naming the
 * clients that couldn't be read (TAX_SERVER_BUILD_PLAN.md, Task 9).
 */

/** How far a run got. Kept in memory alone, so one the connection stopped goes on where it was. */
export type Progress = { runId: string; day: string; sent: Set<string>; unfinished: Set<string> }
export const newProgress = (now: Date): Progress => ({ runId: now.toISOString(), day: cairoDay(now), sent: new Set(), unfinished: new Set() })

/** `later`: worth going on with in a while. `stopped`: not before somebody does what the log says. */
export type Outcome = "done" | "empty" | "later" | "stopped"
/** Reads clients in one browser, opened when it's first needed. */
export type Reader = { read(login: Login): Promise<ClientRead>; close(): Promise<void> }

export async function runOnce({ vault, api, reader, log, progress, signal, clear }: {
    vault: Vault; api: NizmoApi; reader: Reader; log: Logger; progress: Progress; signal?: AbortSignal
    /** Before each client: waits while the portal is another program's. */
    clear?: () => Promise<void>
}): Promise<Outcome> {
    const clients = vault.list()
    if (!clients.length) return "empty"
    const failed = new Map<string, Failed>()

    /** One client; whether it's worth reading again at the end. */
    const one = async (client: (typeof clients)[number]): Promise<"again" | "ok"> => {
        const { taxNumber } = client
        const fail = (error: Failed["error"], why: string) => {
            failed.set(taxNumber, { taxNumber, name: client.name ?? taxNumber, error })
            log.warn(`${taxNumber}: not read. ${why}`)
        }
        let login: ReturnType<Vault["get"]>
        try {
            login = vault.get(taxNumber)
        } catch (e) {
            fail("NO_ANSWER", (e as Error).message)
            return "ok"
        }
        // Removed since the run started.
        if (!login) return "ok"
        if (login.refused) {
            fail("PASSWORD_REFUSED", `The portal refused its password, which isn't tried again until it's changed: nizmo-tax-agent.exe clients set ${taxNumber}`)
            return "ok"
        }
        let read: ClientRead
        try {
            read = await reader.read(login)
        } catch (e) {
            if (!(e instanceof PortalProblem)) throw e
            // The service is being stopped: nothing to say of this client.
            if (signal?.aborted) return "ok"
            if (e.code === "PASSWORD_REFUSED") vault.note(login, { refused: true })
            fail(e.code, e.message)
            return e.code === "NO_ANSWER" ? "again" : "ok"
        }
        if (signal?.aborted) return "ok"
        vault.note(login, { name: read.name })
        const { parts, cut } = inParts(read.sections)
        for (const what of cut) log.warn(`${taxNumber}: ${what}`)
        try {
            let matched = true
            const refused: string[] = [], missing: string[] = []
            for (const sections of parts) {
                const reply = await api.client(progress.runId, progress.day, { ...read, sections })
                matched = reply.matched
                refused.push(...Object.entries(reply.sections).filter(([, what]) => what === "refused").map(([name]) => name))
                missing.push(...Object.entries(sections).filter(([, section]) => !section.ok).map(([name]) => name))
            }
            if (refused.length) log.warn(`${taxNumber}: Nizmo couldn't take its ${refused.join(", ")}. Run problems in Nizmo says why.`)
            if (!matched) log.info(`${taxNumber}: sent, and no client in Nizmo has this tax number yet.`)
            if (refused.length || missing.length) progress.unfinished.add(taxNumber)
        } catch (e) {
            if (!(e instanceof ApiError) || e.retryLater || e.final) throw e
            // Something in this client's alone.
            fail("NO_ANSWER", `Nizmo didn't take it: ${e.message}`)
            return "ok"
        }
        progress.sent.add(taxNumber)
        failed.delete(taxNumber)
        return "ok"
    }

    try {
        const again: typeof clients = []
        for (const client of clients) {
            if (progress.sent.has(client.taxNumber)) continue
            await clear?.()
            if (signal?.aborted) return "later"
            if (await one(client) === "again") again.push(client)
        }
        // The portal is often back by the time the others are done.
        for (const client of again) {
            await clear?.()
            if (signal?.aborted) return "later"
            await one(client)
        }
        if (signal?.aborted) return "later"
        await api.end(progress.runId, [...failed.values()])
        const unfinished = failed.size + progress.unfinished.size
        log.info(`Run: ${progress.sent.size - progress.unfinished.size} sent, ${unfinished} not finished`)
        return "done"
    } catch (e) {
        if (signal?.aborted) return "later"
        if (e instanceof ApiError && e.final) {
            log.error(e.status === 401 || e.code === "TAX_SERVER_REVOKED" ? "Nizmo doesn't know this computer any more. Pair it again with a new code: nizmo-tax-agent.exe enrol ADDRESS CODE"
                : e.code === "TAX_FROM_BOOKMARK" ? "Nizmo takes tax positions from the Bookmark. Choose Office server in Company Settings, on the Client portal tab."
                : e.code === "TAX_DAY_AHEAD" ? "This computer's date is ahead. Set its date and time, then try again."
                : `Nizmo refused this computer: ${e.message}`)
            return "stopped"
        }
        log.error(`The run stopped: ${(e as Error).message}`)
        return "later"
    } finally {
        await reader.close()
    }
}
