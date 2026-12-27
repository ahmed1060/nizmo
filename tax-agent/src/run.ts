import type { Logger } from "../../agent/src/sync"
import { ApiError, MOST_FAILED, type Failed, type NizmoApi, type SentPart } from "./api"
import { PROGRAM_BODY_LIMIT } from "../../lib/program-limits"
import { ALONE, type Turn } from "./other"
import { bytes, inParts, MOST_CLIENTS, ROOM } from "./parts"
import { PortalProblem, type ClientRead } from "./portal"
import { isRead, isSent, isUnread, type SavedRun } from "./saved"
import { cairoDay } from "./sections"
import type { Client, Login, Vault } from "./vault"

/**
 * One run: every client on this computer, read on the portal and kept here as
 * soon as it's read (./saved). Once all are, they're sent to Nizmo together,
 * with the run's end, naming the clients that couldn't be read. Stopped at any
 * point, the next goes on from there (TAX_SERVER_BUILD_PLAN.md, Task 9).
 */

/** `later`: worth going on with in a while. `stopped`: not before somebody does what the log says. */
export type Outcome = "done" | "empty" | "later" | "stopped"
/** Reads clients in one browser, opened when it's first needed. */
export type Reader = { read(login: Login): Promise<ClientRead>; close(): Promise<void> }
/** First, and once more at the end. */
const MOST_TRIES = 2
/** A client the agent never lives to finish is left for the next run, not signed in to all day. */
const MOST_BEGUN = 3
/** Nizmo failing on one client: twice in one go, and again half an hour later. Then it's the client, and the run ends without it. */
const MOST_FAULTS = 4

type Run = {
    vault: Vault; api: NizmoApi; reader: Reader; log: Logger; saved: SavedRun; signal?: AbortSignal
    now?: () => Date
    /** Whose turn on the portal it is. */
    turn?: Turn
    /** The internet is there, so a client with no answer is the portal's doing. */
    online?: () => Promise<boolean>
    /** The run ended, having last read a client then. Before what's kept of it is cleared. */
    ended?: (lastAt: Date) => void
}

export async function runOnce(run: Run): Promise<Outcome> {
    const { vault, reader, log, saved, signal, turn = ALONE, now = () => new Date() } = run
    const clients = vault.list()
    if (!clients.length) return "empty"
    try {
        if (saved.open(now())) log.info("Going on with the run that was stopped.")
        try {
            await readAll(run, clients)
        } finally {
            await reader.close()
            turn.leave()
        }
        if (signal?.aborted) return "later"
        const { sent, unfinished } = await sendAll(run, clients)
        log.info(`Run: ${sent} sent, ${unfinished} not finished`)
        run.ended?.(saved.lastAt)
        try {
            saved.clear()
        } catch (e) {
            if (saved.unfinished()) throw e
            log.warn("Some of what was read couldn't be cleared from this computer. The next run clears it first.")
        }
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
    }
}

/** Every client not read yet, then once more the ones the portal didn't answer for: it's often back by then. */
async function readAll({ vault, reader, log, saved, signal, turn = ALONE, now = () => new Date(), online = async () => true }: Run, clients: Client[]): Promise<void> {
    /** Nothing said of this client: it wasn't the portal. */
    const cut = async () => {
        saved.over()
        if (!signal?.aborted) throw new Error("This computer's internet connection was lost.")
    }
    /** As it is now: changed or removed since the run started, that's what counts. */
    const loginOf = (taxNumber: string, first: boolean): ReturnType<Vault["get"]> => {
        let login: ReturnType<Vault["get"]>
        try {
            login = vault.get(taxNumber)
        } catch (e) {
            if (first) log.warn(`${taxNumber}: not read. ${(e as Error).message}`)
            return null
        }
        if (!login?.refused) return login
        if (first) log.warn(`${taxNumber}: not read. The portal refused its password, which isn't tried again until it's changed: nizmo-tax-agent.exe clients set ${taxNumber}`)
        return null
    }
    const one = async (taxNumber: string, name: string | null, tries: number, first: boolean) => {
        if (!loginOf(taxNumber, first)) return
        await turn.take()
        if (signal?.aborted) return
        // Its turn may have been hours in coming.
        const login = loginOf(taxNumber, first)
        if (!login) return
        const fail = (error: Failed["error"], why: string, tried = MOST_TRIES) => {
            log.warn(`${taxNumber}: not read. ${why}`)
            saved.put({ taxNumber, name: name ?? taxNumber, error, tries: tried })
        }
        if (saved.begin(taxNumber, now()) > MOST_BEGUN) {
            fail("NO_ANSWER", `The agent stopped ${MOST_BEGUN} times while reading it, so it's left for the next run.`)
            return saved.over()
        }
        let read: ClientRead
        try {
            read = await reader.read(login)
        } catch (e) {
            // The service is being stopped: nothing to say of this client.
            if (!(e instanceof PortalProblem) || signal?.aborted) {
                saved.over()
                if (signal?.aborted) return
                throw e
            }
            if (e.code === "NO_ANSWER" && !await online()) return cut()
            if (e.code === "PASSWORD_REFUSED") {
                vault.note(login, { refused: true })
                log.warn(`${taxNumber}: not read. ${e.message}`)
            } else {
                fail(e.code, e.message, e.code === "NO_ANSWER" ? tries + 1 : MOST_TRIES)
            }
            return saved.over()
        }
        if (signal?.aborted || (Object.values(read.sections).some(section => !section.ok && section.error === "NO_ANSWER") && !await online())) return cut()
        vault.note(login, { name: read.name })
        saved.put({ taxNumber, name: read.name, readOn: cairoDay(now()), sections: read.sections })
        saved.over()
    }
    const triesOf = (taxNumber: string) => {
        const entry = saved.get(taxNumber)
        return !entry ? 0 : isUnread(entry) ? entry.tries : MOST_TRIES
    }
    for (let round = 0; round < MOST_TRIES; round++) {
        for (const { taxNumber, name } of clients) {
            if (signal?.aborted) return
            const tries = triesOf(taxNumber)
            if (tries <= round) await one(taxNumber, name, tries, round === 0)
        }
    }
}

/** Every client read and not sent, in as few requests as they fit in, the last with the run's end. */
async function sendAll({ vault, api, log, saved, signal }: Run, clients: Client[]): Promise<{ sent: number; unfinished: number }> {
    // Not one taken off this computer since it was read.
    const here = new Set(vault.list().map(client => client.taxNumber))
    const waiting = clients.map(client => client.taxNumber).filter(taxNumber => here.has(taxNumber) && isRead(saved.get(taxNumber)))
    /** The clients being sent: how many parts are still to be answered for, and what Nizmo or the portal left out. */
    const open = new Map<string, { parts: number; matched: boolean; refused: string[]; missing: string[] }>()
    const tried = new Set<string>()
    /** Kept to be sent again later: Nizmo may only be down for a moment, and they're read already. */
    const left: string[] = []
    let parts: SentPart[] = []

    const failed = (): Failed[] => {
        const now = new Map(vault.list().map(client => [client.taxNumber, client]))
        return clients.flatMap(({ taxNumber }): Failed[] => {
            const entry = saved.get(taxNumber), client = now.get(taxNumber)
            // Taken off this computer since: the run says nothing of it.
            if (isRead(entry) || isSent(entry) || !client) return []
            if (isUnread(entry)) return [{ taxNumber, name: entry.name, error: entry.error }]
            return [{ taxNumber, name: client.name ?? taxNumber, error: client.refused ? "PASSWORD_REFUSED" : "NO_ANSWER" }]
        })
    }
    const drop = (taxNumber: string) => {
        open.delete(taxNumber)
        parts = parts.filter(part => part.taxNumber !== taxNumber)
    }
    const answered = ({ taxNumber, name, sections }: SentPart, reply: Awaited<ReturnType<NizmoApi["clients"]>>["clients"][number]) => {
        const client = open.get(taxNumber)
        // Another part of it was refused already.
        if (!client) return
        if ("error" in reply) {
            drop(taxNumber)
            const entry = saved.get(taxNumber)
            if (reply.error === "SERVER_ERROR" && isRead(entry)) {
                const faults = (entry.faults ?? 0) + 1
                if (faults < MOST_FAULTS) {
                    saved.put({ ...entry, faults })
                    if (tried.has(taxNumber)) left.push(taxNumber)
                    else waiting.push(taxNumber)
                    tried.add(taxNumber)
                    return
                }
            }
            // Something in this client's alone.
            log.warn(`${taxNumber}: Nizmo didn't take it (${reply.error}).`)
            saved.put({ taxNumber, name, error: "NO_ANSWER", tries: MOST_TRIES })
            return
        }
        client.matched = reply.matched
        client.refused.push(...Object.entries(reply.sections).filter(([, what]) => what === "refused").map(([section]) => section))
        client.missing.push(...Object.entries(sections).filter(([, section]) => !section.ok).map(([section]) => section))
        if (--client.parts) return
        open.delete(taxNumber)
        if (client.refused.length) log.warn(`${taxNumber}: Nizmo couldn't take its ${client.refused.join(", ")}. Run problems in Nizmo says why.`)
        if (!client.matched) log.info(`${taxNumber}: sent, and no client in Nizmo has this tax number yet.`)
        saved.put({ taxNumber, sent: true, unfinished: client.refused.length + client.missing.length > 0 })
    }

    let ended = false
    while (!ended && (waiting.length || parts.length)) {
        if (signal?.aborted) throw new Error("Stopped.")
        // A request's worth, a client at a time: they're never all in memory.
        for (let size = bytes(parts); waiting.length && parts.length < MOST_CLIENTS && size < ROOM;) {
            const taxNumber = waiting.shift()!
            const entry = saved.get(taxNumber)
            if (!isRead(entry)) continue
            const { parts: of, cut } = inParts(entry.sections)
            if (!tried.has(taxNumber)) for (const what of cut) log.warn(`${taxNumber}: ${what}`)
            open.set(taxNumber, { parts: of.length, matched: true, refused: [], missing: [] })
            const made = of.map(sections => ({ taxNumber, name: entry.name, readOn: entry.readOn, sections }))
            parts.push(...made)
            size += bytes(made)
        }
        if (parts.length && parts.every(part => tried.has(part.taxNumber))) await api.pause()
        let size = 0
        const over = parts.findIndex((part, at) => at >= MOST_CLIENTS || ((size += bytes(part) + 1) > ROOM && at > 0))
        const batch = over < 0 ? parts : parts.slice(0, over)
        const names = over < 0 && !waiting.length && !left.length ? failed() : null
        const last = names && names.length <= MOST_FAILED && size + bytes(names) < PROGRAM_BODY_LIMIT - 1024
        const reply = await api.clients(saved.runId, batch, last ? names : undefined)
        if (!reply.clients.length) throw new Error("Nizmo took none of the clients.")
        parts = parts.slice(reply.clients.length)
        reply.clients.forEach((one, at) => { if (batch[at]) answered(batch[at], one) })
        ended = reply.ended
    }
    if (left.length) throw new Error(`Nizmo failed on ${left.length} of the clients. The others were sent.`)
    if (!ended) await api.end(saved.runId, failed())
    const entries = clients.map(client => saved.get(client.taxNumber)).filter(isSent)
    const whole = entries.filter(entry => !entry.unfinished).length
    return { sent: whole, unfinished: entries.length - whole + failed().length }
}
