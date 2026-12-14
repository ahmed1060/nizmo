// Continue the account transition once all mounted editors are done, with
// the existing grace period to cover an editor or network request that stalls.
const EMERGENCY_SAVE_GRACE_MS = 8000
const EMERGENCY_SAVE_EVENT = "app:suspend-detected"

type RegisterSave = (save: Promise<void>) => void

export function listenForEmergencySave(save: () => Promise<void>): () => void {
    const onSave = (event: Event) => {
        const register = (event as CustomEvent<RegisterSave>).detail
        register(Promise.resolve().then(save))
    }
    window.addEventListener(EMERGENCY_SAVE_EVENT, onSave)
    return () => window.removeEventListener(EMERGENCY_SAVE_EVENT, onSave)
}

export async function waitForEmergencySave(): Promise<void> {
    const saves: Promise<void>[] = []
    // Dispatch is synchronous, so every mounted editor can register before waiting.
    window.dispatchEvent(new CustomEvent<RegisterSave>(EMERGENCY_SAVE_EVENT, {
        detail: save => { saves.push(save) },
    }))
    if (!saves.length) return
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        await Promise.race([
            Promise.allSettled(saves),
            new Promise<void>(resolve => { timer = setTimeout(resolve, EMERGENCY_SAVE_GRACE_MS) }),
        ])
    } finally {
        clearTimeout(timer)
    }
}
