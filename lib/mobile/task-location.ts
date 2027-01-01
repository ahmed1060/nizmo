import { attestedText, taskLocationChallenge } from "@/lib/attendance/signed-text"
import { deviceFingerprint } from "./fingerprint"
import { appPlatform, checkInDevice, type CheckInDevice, type Platform } from "./native"

/**
 * What the Nizmo app says of a task's location beside the location itself
 * (LATER_CHANGES_PLAN.md §7.83): the phone's own word on whether it was
 * simulated, and Google's or Apple's proof that it came from our genuine app.
 *
 * It only watches. The location sent is still the page's own reading, taken
 * as it always was, and nothing here stops it, changes it or asks the person
 * anything: whatever the phone can't say in a few seconds is left out, and
 * the server notes that it wasn't said.
 */

/** Sent beside a task's location, from inside the app only. */
export type AppSigns = {
    platform: Platform
    /** The phone's word; null when it couldn't be asked, or didn't answer in time. */
    mocked: boolean | null
    nonce?: string
    /** Which registered phone this is, when it's one: an iPhone's proof is checked with the key kept as it registered. */
    keyFingerprint?: string
    token?: string
}

/** Sends JSON and gives back the response's data, or throws, as a check-in's does (check-in-flow.ts). */
type Post = (url: string, body: unknown) => Promise<any>

export type Reading = { latitude: number; longitude: number; accuracy: number }

/** How long a location found already waits for the phone's word, then for the proof. */
const WAITS_MS = { mark: 3_000, proof: 4_000 }

const askServer: Post = async (url, body) => {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return (await res.json()).data
}

/** Its answer, or null if it fails or takes longer. */
async function within<T>(answer: Promise<T>, ms: number): Promise<T | null> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([answer, new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), ms) })])
    } catch {
        return null
    } finally {
        clearTimeout(timer)
    }
}

/**
 * Asks the phone, for one location being taken; null in a browser.
 *
 * `begin` once the page has its first reading, not before: the person has
 * then allowed the location, and a second question at the same moment would
 * have Android refuse one of the two. `signs` once the reading to send is
 * chosen: the proof covers that very reading.
 */
export function taskLocationSigns(taskId: string, post: Post = askServer, device: CheckInDevice | null = checkInDevice(), platform: Platform | null = appPlatform(), waits = WAITS_MS) {
    if (!platform) return null
    let asked: { mark: Promise<boolean | null>; number: Promise<string | null> } | null = null

    const begin = () => {
        if (asked || !device) return
        asked = {
            // The same phone at the same moment: simulated, both readings are.
            mark: (async () => (await device.mayLocate()) ? (await device.location()).mocked : null)(),
            number: (async () => ((await post(`/api/tasks/${taskId}/location-proof`, {}))?.nonce as string | null) ?? null)(),
        }
        // Not unhandled while the page still looks for a better reading.
        asked.mark.catch(() => {})
        asked.number.catch(() => {})
    }

    const signs = async (reading: Reading): Promise<AppSigns> => {
        begin()
        // A build from before the plugin: from the app, with nothing it can say.
        if (!device || !asked) return { platform, mocked: null }
        const mocked = await within(asked.mark, waits.mark)
        const proof = await within(proofOf(device, asked.number, nonce => attestedText("TASK_LOCATION", taskLocationChallenge({ nonce, taskId, ...reading, mocked }))), waits.proof)
        return { platform, mocked, ...proof }
    }

    return { begin, signs }
}

/** No number, the check is off: neither Google nor Apple is asked anything. */
async function proofOf(device: CheckInDevice, number: Promise<string | null>, textFor: (nonce: string) => string) {
    const nonce = await number
    if (!nonce) return {}
    const [token, keyFingerprint] = await Promise.all([
        // Any purpose but REGISTER is an assertion on an iPhone, with the key it registered with; Android has one kind.
        device.attestation(textFor(nonce), "CHECK_IN"),
        deviceFingerprint(device).catch(() => null),
    ])
    return { nonce, ...(token ? { token } : {}), ...(keyFingerprint ? { keyFingerprint } : {}) }
}
