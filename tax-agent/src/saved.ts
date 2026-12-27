import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeSync } from "node:fs"
import { join } from "node:path"
import { taxNumberKey } from "../../lib/tax-number"
import { patiently } from "./files"
import { cairoDay, type PortalError, type Sections } from "./sections"

/**
 * The run that isn't over, kept on this computer as it goes (§7.79): each
 * client in a file of its own as soon as it's read, until Nizmo has it. So a
 * run a restart or a power cut stopped goes on from the client it was on, and
 * everything is sent together at the end.
 *
 * In the data folder, which only administrators and the service may open.
 * What the clients' files hold is theirs: none of it goes in the log.
 */

/** What became of a client: read and waiting to be sent; not read, after so many tries; or sent. */
export type Read = { taxNumber: string; name: string; readOn: string; sections: Sections; /** How many times Nizmo failed on it. */ faults?: number }
export type Unread = { taxNumber: string; name: string; error: PortalError; tries: number }
export type Sent = { taxNumber: string; sent: true; unfinished: boolean }
export type Entry = Read | Unread | Sent
export const isRead = (entry: Entry | null): entry is Read => !!entry && "sections" in entry
export const isUnread = (entry: Entry | null): entry is Unread => !!entry && "error" in entry
export const isSent = (entry: Entry | null): entry is Sent => !!entry && "sent" in entry

/** `lastAt`: when it last read, or began. `reading`: the client being read, and how many times the agent has begun it. */
type Head = { runId: string; lastAt: string; reading: { key: string; times: number } | null }

/** On the disk before it takes the old one's place, so a power cut leaves one or the other, whole. */
function keep(path: string, value: unknown): void {
    const file = openSync(`${path}.tmp`, "w", 0o600)
    try {
        writeSync(file, JSON.stringify(value))
        fsyncSync(file)
    } finally {
        closeSync(file)
    }
    patiently(() => renameSync(`${path}.tmp`, path))
}

function load<T>(path: string): T | null {
    let text: string
    try {
        text = readFileSync(path, "utf8")
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return null
        throw e
    }
    // Damaged: as if it weren't there, so that client is read again.
    try { return JSON.parse(text) as T } catch { return null }
}

const HEAD = "run.json"

export class SavedRun {
    private head: Head | null = null
    constructor(private readonly folder: string) {}

    private file(taxNumber: string) { return join(this.folder, `${taxNumberKey(taxNumber)}.json`) }
    /** One was begun and hasn't ended. */
    unfinished(): boolean { return existsSync(join(this.folder, HEAD)) }

    /** The run to go on with, or a new one; and whether it's one to go on with. */
    open(now: Date): boolean {
        mkdirSync(this.folder, { recursive: true, mode: 0o700 })
        const was = load<Head>(join(this.folder, HEAD))
        if (!was?.runId) {
            // Files without their run are of one that ended, cut short as it was being cleared.
            this.clear()
            this.head = { runId: now.toISOString(), lastAt: now.toISOString(), reading: null }
            keep(join(this.folder, HEAD), this.head)
            return false
        }
        this.head = was
        for (const name of readdirSync(this.folder)) {
            if (name === HEAD || !name.endsWith(".json")) continue
            const entry = load<Entry>(join(this.folder, name))
            // Read while this computer's clock was ahead: the day it has isn't its own, and Nizmo would refuse them all for it.
            if (isRead(entry) && entry.readOn > cairoDay(now)) unlinkSync(join(this.folder, name))
        }
        return true
    }

    private get run(): Head {
        if (!this.head) throw new Error("No run is open.")
        return this.head
    }
    get runId() { return this.run.runId }
    /** When it last read a client, or began. */
    get lastAt() { return new Date(this.run.lastAt) }

    /** This client is about to be read: how many times it has been begun without the agent living to say how it went. */
    begin(taxNumber: string, now: Date): number {
        const key = taxNumberKey(taxNumber) ?? ""
        const times = this.run.reading?.key === key ? this.run.reading.times + 1 : 1
        this.head = { ...this.run, lastAt: now.toISOString(), reading: { key, times } }
        keep(join(this.folder, HEAD), this.head)
        return times
    }
    /** It was read, or left off on purpose. */
    over(): void {
        this.head = { ...this.run, reading: null }
        keep(join(this.folder, HEAD), this.head)
    }

    get(taxNumber: string): Entry | null { return load<Entry>(this.file(taxNumber)) }
    put(entry: Entry): void { keep(this.file(entry.taxNumber), entry) }

    /**
     * It ended: nothing of it is left here. The run's own file goes first: cut
     * short after that, the clients' files are of no run, and the next clears
     * them. The other way round, the ones gone would be read again.
     */
    clear(): void {
        patiently(() => rmSync(join(this.folder, HEAD), { force: true }))
        this.head = null
        for (const name of existsSync(this.folder) ? readdirSync(this.folder) : []) patiently(() => rmSync(join(this.folder, name), { force: true }))
    }
}
