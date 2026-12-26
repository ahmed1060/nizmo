import { withStandardHandler } from "@/lib/api-utils"
import { deviceSeen, readDevices, TURN_ON_LIMIT, turnOnDevice } from "@/lib/notice-device-routes"

export const GET = withStandardHandler(readDevices)
export const POST = withStandardHandler(turnOnDevice, { rateLimit: TURN_ON_LIMIT })
export const PUT = withStandardHandler(deviceSeen)
