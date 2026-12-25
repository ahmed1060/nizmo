import { readFileSync, renameSync, writeFileSync } from "node:fs"

/** What's kept on this computer beside the logins: where Nizmo is, the token it gave, and the day of the last run. */
export type State = { server: string | null; token: string | null; lastRunDay: string | null }

export function loadState(path: string): State {
    let text: string
    try {
        text = readFileSync(path, "utf8")
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return { server: null, token: null, lastRunDay: null }
        throw e
    }
    const words = (value: unknown) => (typeof value === "string" ? value : null)
    try {
        const kept = JSON.parse(text) as Record<string, unknown>
        return { server: words(kept.server), token: words(kept.token), lastRunDay: words(kept.lastRunDay) }
    } catch {
        // Cut short by a power cut: paired again, and nothing else is lost.
        return { server: null, token: null, lastRunDay: null }
    }
}

export function saveState(path: string, state: State): void {
    writeFileSync(`${path}.tmp`, JSON.stringify(state, null, 1), { mode: 0o600 })
    renameSync(`${path}.tmp`, path)
}
