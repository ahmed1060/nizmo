import { prisma } from "@/lib/prisma"
import { webPushAccount } from "@/lib/push/web"

/** For System health: whether the server can send to people's devices, how many there are, and what went in the last day, to the check-in app too. */
export async function deviceNoticesHealth(now = new Date()) {
    const [devices, sentLastDay] = await Promise.all([
        prisma.noticeDevice.count(),
        prisma.notification.count({ where: { pushedAt: { gte: new Date(now.getTime() - 24 * 60 * 60_000) } } }),
    ])
    return { configured: webPushAccount() !== null, devices, sentLastDay }
}
