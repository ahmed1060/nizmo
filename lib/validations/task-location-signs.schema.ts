import { z } from "zod"

/** What the app says of a task's location (LATER_CHANGES_PLAN.md §7.83). */
const appSignsSchema = z.object({
    platform: z.enum(["ANDROID", "IOS"]),
    mocked: z.boolean().nullable(),
    nonce: z.string().min(20).max(100).optional(),
    keyFingerprint: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    token: z.string().min(1).max(20_000).optional(),
})

export type SentAppSigns = z.infer<typeof appSignsSchema>

/**
 * Taken out of the request's body, whatever it holds: the handler keeps that
 * body in the audit log, which a company's own people may read, and these
 * are the Super Admin's alone. Anything but what the app sends is as though
 * it weren't there: it never stops a location.
 */
export function takeAppSigns(body: unknown): SentAppSigns | null {
    if (!body || typeof body !== "object" || !("appSigns" in body)) return null
    const sent = body.appSigns
    delete body.appSigns
    const parsed = appSignsSchema.safeParse(sent)
    return parsed.success ? parsed.data : null
}
