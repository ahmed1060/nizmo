import { withStandardHandler } from "@/lib/api-utils"
import { removeDevice } from "@/lib/notice-device-routes"

export const DELETE = withStandardHandler(removeDevice, { clientArea: true })
