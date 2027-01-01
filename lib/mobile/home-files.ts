import { fileToShare, shareFile, type AppFile, type Arriving, type ShareSheet } from "@/lib/mobile/files"

/**
 * A file on an iPhone's home screen, from its press to the phone's share
 * sheet (LATER_CHANGES_PLAN.md §7.77). The sheet opens by itself for a file
 * that comes in time. iOS opens it only within seconds of a press, so for one
 * that comes later the window (components/ui/FileComing.tsx) has a button that
 * opens it, and for one that doesn't come, a button that tries again.
 */
export type HomeFile = { file: AppFile } & (
    | { state: "coming" } & Arriving
    | { state: "ready"; ready: File }
    | { state: "failed" })

/** The window comes only for a file that takes longer than this: one that's there at once would only make it flash. */
const SLOW_MS = 300
/** The sheet is refused at once or not at all: by now it's up, over the page. */
const UP_MS = 500

/** One file at a time: a press while one is on its way, or in the window, does nothing. `show` draws the window, or takes it away with null. */
export function homeFiles(sheet: ShareSheet, show: (now: HomeFile | null) => void) {
    let shown: HomeFile | null = null
    let coming: AbortController | null = null
    /** Counts the files brought and the windows closed: what an earlier one still says is no longer wanted. */
    let turn = 0
    const say = (now: HomeFile | null) => { shown = now; show(now) }

    /** Nothing is awaited here before the sheet is asked for, or a press wouldn't count. */
    const hand = async (file: AppFile, ready: File, pressed: boolean) => {
        const mine = turn
        const asked = shareFile(sheet, ready)
        // The window goes once the sheet is over it. Some iPhones never say that the sheet closed, so that isn't waited for.
        const up = setTimeout(() => { if (mine === turn && shown) say(null) }, UP_MS)
        const end = await asked.catch(() => "failed" as const)
        clearTimeout(up)
        if (mine !== turn) return
        if (end === "press-again" && !pressed) say({ state: "ready", file, ready })
        // Refused straight from a press too: another one wouldn't help.
        else if (end === "press-again" || end === "failed") say({ state: "failed", file })
        else if (shown) say(null)
    }

    const bring = async (file: AppFile) => {
        const mine = coming = new AbortController()
        turn++
        let known: Arriving = { name: file.name }
        // Let go of, it may still be on its way: it's drawn no more.
        const draw = () => { if (!mine.signal.aborted) say({ state: "coming", file, ...known }) }
        const slow = setTimeout(draw, SLOW_MS)
        try {
            const ready = await fileToShare(file, {
                signal: mine.signal,
                arriving: now => { known = now; if (shown) draw() },
            })
            if (mine.signal.aborted) return
            clearTimeout(slow)
            coming = null
            await hand(file, ready, false)
        } catch {
            if (mine.signal.aborted) return
            coming = null
            say({ state: "failed", file })
        } finally {
            clearTimeout(slow)
        }
    }

    return {
        /** A file's link, or the button that makes one, was pressed. */
        give(file: AppFile) { if (!coming && !shown) void bring(file) },
        /** Open file, in the window. */
        open() { if (shown?.state === "ready") void hand(shown.file, shown.ready, true) },
        /** Try again, in the window, which stays while it's brought. */
        again() {
            if (shown?.state !== "failed") return
            const { file } = shown
            say({ state: "coming", file, name: file.name })
            void bring(file)
        },
        /** Cancel or Close, or the page was left: what's on its way is let go. */
        dismiss() {
            coming?.abort()
            coming = null
            turn++
            if (shown) say(null)
        },
    }
}
