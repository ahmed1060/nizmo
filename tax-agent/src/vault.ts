import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"
import { readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { LockedError, acquireLock } from "../../agent/src/lock"
import { taxNumberKey, taxNumberTyped } from "../../lib/tax-number"
import type { Protector } from "./protect"

/**
 * The clients' logins on the tax portal, kept on this computer alone and
 * never sent to Nizmo (TAX_SERVER_PLAN.md §2). Each is encrypted with a key
 * of this file's own, and that key by Windows for this computer.
 *
 * A login is added or changed while the service runs, so every change reads
 * the file again and saves it whole, one at a time.
 */

export type Login = { taxNumber: string; username: string; password: string }
type Entry = {
    taxNumber: string
    sealed: string
    /** What the portal calls the client, once it's been read. */
    name?: string
    /** The portal refused this password: not tried again until it's changed, so the account isn't locked. */
    refused?: true
}
type File = { version: 1; key: string; clients: Record<string, Entry> }
export type Client = { taxNumber: string; name: string | null; refused: boolean }

const keyOf = (taxNumber: string) => {
    const key = taxNumberKey(taxNumber)
    if (!key) throw new Error(`${taxNumber} isn't a tax number.`)
    return key
}
const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

export class Vault {
    private readonly path: string
    private readonly lockPath: string
    /** Opened by Windows once for each run of the program. */
    private opened: { sealed: string; key: Buffer } | null = null

    constructor(folder: string, private readonly protector: Protector) {
        this.path = join(folder, "clients.json")
        this.lockPath = join(folder, "clients.lock")
    }

    private read(): File | null {
        let text: string
        try {
            text = readFileSync(this.path, "utf8")
        } catch (e) {
            if ((e as NodeJS.ErrnoException).code === "ENOENT") return null
            if (["EPERM", "EACCES"].includes((e as NodeJS.ErrnoException).code ?? "")) throw new Error("The saved logins can't be opened. Open Command Prompt as administrator and try again.")
            throw e
        }
        try {
            const file = JSON.parse(text) as File
            if (file.version === 1 && typeof file.key === "string" && file.clients) return file
        } catch { /* said below */ }
        throw new Error("The saved logins' file is damaged. Delete data\\clients.json and add the clients again.")
    }

    private fileKey(file: File): Buffer {
        if (this.opened?.sealed !== file.key) this.opened = { sealed: file.key, key: this.protector.open(Buffer.from(file.key, "base64")) }
        return this.opened.key
    }

    /** One change at a time, on the file as it is now. */
    private change<T>(edit: (file: File) => T): T {
        let lock: { release(): void } | null = null
        for (const until = Date.now() + 10_000; !lock;) {
            try {
                lock = acquireLock(this.lockPath)
            } catch (e) {
                if (!(e instanceof LockedError) || Date.now() > until) throw e
                sleep(100)
            }
        }
        try {
            let file = this.read()
            if (!file) {
                const key = randomBytes(32)
                file = { version: 1, key: this.protector.seal(key).toString("base64"), clients: {} }
                this.opened = { sealed: file.key, key }
            }
            const result = edit(file)
            writeFileSync(`${this.path}.tmp`, JSON.stringify(file, null, 1), { mode: 0o600 })
            renameSync(`${this.path}.tmp`, this.path)
            return result
        } finally {
            lock.release()
        }
    }

    private seal(file: File, id: string, login: Pick<Login, "username" | "password">): string {
        const iv = randomBytes(12)
        const cipher = createCipheriv("aes-256-gcm", this.fileKey(file), iv)
        // Tied to its client: one client's can't be put in another's place.
        cipher.setAAD(Buffer.from(id))
        const sealed = Buffer.concat([cipher.update(JSON.stringify([login.username, login.password]), "utf8"), cipher.final()])
        return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString("base64")
    }

    private unseal(file: File, id: string, entry: Entry): Login {
        try {
            const bytes = Buffer.from(entry.sealed, "base64")
            const decipher = createDecipheriv("aes-256-gcm", this.fileKey(file), bytes.subarray(0, 12))
            decipher.setAAD(Buffer.from(id))
            decipher.setAuthTag(bytes.subarray(12, 28))
            const [username, password] = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8")) as [string, string]
            return { taxNumber: entry.taxNumber, username, password }
        } catch {
            throw new Error(`The saved login of ${entry.taxNumber} doesn't open. Add it again: nizmo-tax-agent.exe clients set ${entry.taxNumber}`)
        }
    }

    list(): Client[] {
        return Object.values(this.read()?.clients ?? {}).map(entry => ({ taxNumber: entry.taxNumber, name: entry.name ?? null, refused: entry.refused === true }))
    }

    /** One client's login, and whether the portal refused it last time. */
    get(taxNumber: string): (Login & { refused: boolean; name: string | null }) | null {
        const file = this.read()
        const id = keyOf(taxNumber)
        const entry = file?.clients[id]
        return file && entry ? { ...this.unseal(file, id, entry), refused: entry.refused === true, name: entry.name ?? null } : null
    }

    /** Adds logins or changes them. One that's as it was stays so, refused if it was. */
    set(logins: Login[]): { added: number; changed: number; same: number } {
        return this.change(file => {
            const done = { added: 0, changed: 0, same: 0 }
            for (const login of logins) {
                const id = keyOf(login.taxNumber)
                const was = file.clients[id]
                let old: Login | null = null
                try { old = was ? this.unseal(file, id, was) : null } catch { /* replaced */ }
                if (old && old.username === login.username && old.password === login.password) { done.same++; continue }
                file.clients[id] = { taxNumber: taxNumberTyped(login.taxNumber), sealed: this.seal(file, id, login), ...(was?.name ? { name: was.name } : {}) }
                if (was) done.changed++
                else done.added++
            }
            return done
        })
    }

    remove(taxNumber: string): boolean {
        const id = keyOf(taxNumber)
        return this.change(file => {
            if (!file.clients[id]) return false
            delete file.clients[id]
            return true
        })
    }

    /**
     * What a sign-in found: the client's name, or a password refused. Only of
     * the login that was tried: one changed meanwhile hasn't been.
     */
    note(tried: Login, found: { name: string } | { refused: true }): void {
        const id = keyOf(tried.taxNumber)
        this.change(file => {
            const entry = file.clients[id]
            if (!entry) return
            if ("name" in found) {
                if (found.name) entry.name = found.name
                return
            }
            const now = this.unseal(file, id, entry)
            if (now.username === tried.username && now.password === tried.password) entry.refused = true
        })
    }
}
