import { withStandardHandler } from "@/lib/api-utils"
import { deviceSeen, readDevices, TURN_ON_LIMIT, turnOnDevice } from "@/lib/notice-device-routes"

export const GET = withStandardHandler(readDevices, { clientArea: true })
export const POST = withStandardHandler(turnOnDevice, { clientArea: true, rateLimit: TURN_ON_LIMIT })
export const PUT = withStandardHandler(deviceSeen, { clientArea: true })
