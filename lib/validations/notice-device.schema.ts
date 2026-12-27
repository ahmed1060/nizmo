import { z } from "zod"
import { DEVICE_KINDS } from "@/lib/device-notice"

const endpoint = z.string().url().max(2000)

/** What a browser gives of its subscription (PushSubscription.toJSON). */
export const turnOnDeviceSchema = z.object({
    endpoint,
    keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
})

export const seenDeviceSchema = z.object({ endpoint })

const minute = z.number().int().min(0).max(24 * 60 - 1)
export const deviceChoicesSchema = z.object({
    kindsOff: z.array(z.enum(DEVICE_KINDS)).max(DEVICE_KINDS.length).transform(kinds => [...new Set(kinds)]),
    quietOn: z.boolean(),
    quietFrom: minute,
    quietTo: minute,
}).refine(c => !c.quietOn || c.quietFrom !== c.quietTo, { message: "Quiet hours need an end after their start.", path: ["quietTo"] })
