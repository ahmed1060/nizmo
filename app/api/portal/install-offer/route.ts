import { withStandardHandler } from "@/lib/api-utils"
import { keepInstallChoice } from "@/lib/install-offer-routes"

export const POST = withStandardHandler(keepInstallChoice, { clientArea: true })
