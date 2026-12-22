import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { enrollClientMfa } from "@/lib/services/client-mfa.service"

export const POST = withStandardHandler(async (_req, session) =>
    ApiResponse.success(await enrollClientMfa(session.user.id)),
{ clientArea: true, allowClientMfaSetup: true })
