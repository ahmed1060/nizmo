"use client"

import { useSyncExternalStore } from "react"
import { deviceSupport } from "@/lib/device-notices-client"

/**
 * This browser's part in installing the site (THIRD_CHANGES_PLAN.md §1.4).
 * Chrome and Edge say when they can, and ask the question themselves; an
 * iPhone or iPad only has steps to follow; any other browser has neither.
 */

/** Chrome's and Edge's own question, which can be asked once (BeforeInstallPromptEvent). */
export type InstallQuestion = Event & { prompt: () => Promise<{ outcome: "accepted" | "dismissed" } | void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> }

export type InstallWay = "ask" | "steps"

let question: InstallQuestion | null = null
const heard = new Set<() => void>()
const tell = () => heard.forEach(fn => fn())
const finished = new Set<() => void>()

// Heard from the moment this file loads: the browser may say so before the
// page is drawn, and says it once.
if (typeof window !== "undefined") {
    window.addEventListener("beforeinstallprompt", event => {
        // Its own strip at the bottom of the screen stays away: the bar is the offer.
        event.preventDefault()
        question = event as InstallQuestion
        tell()
    })
    window.addEventListener("appinstalled", () => {
        question = null
        tell()
        finished.forEach(fn => fn())
    })
}

const subscribe = (fn: () => void) => { heard.add(fn); return () => { heard.delete(fn) } }
const wayHere = (): InstallWay | null => question ? "ask" : deviceSupport() === "add-to-home" ? "steps" : null

/** How the site can be installed here, or null where it can't, or already is. */
export const useInstallWay = () => useSyncExternalStore(subscribe, wayHere, () => null)

/** Calls `fn` once the browser says it's installed, from its own menu too. */
export function onInstalled(fn: () => void): () => void {
    finished.add(fn)
    return () => { finished.delete(fn) }
}

/** Asks the browser's own question, straight from the press. Declined, the browser offers again when it chooses. */
export async function askToInstall(): Promise<void> {
    const asked = question
    if (!asked) return
    question = null
    try {
        await asked.prompt()
        await asked.userChoice
    } catch { /* Not asked: as if declined. */ } finally {
        tell()
    }
}
