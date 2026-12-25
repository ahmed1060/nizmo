import { NextResponse } from "next/server"
import { refusedTaxServer, withTaxServerEnrolment } from "@/lib/tax-server/handler"
import { TaxServerService } from "@/lib/services/tax-server.service"

/**
 * A tax server's first call (TAX_SERVER_BUILD_PLAN.md): the one-time code
 * shown on the Client portal tab, exchanged for the token it uses from then
 * on. Body: `{ code, hostname?, version? }`.
 */
export const POST = withTaxServerEnrolment(async (_req, body) => {
    const str = (v: unknown) => (typeof v === "string" ? v : null)
    const code = str(body.code)
    if (!code) return NextResponse.json({ success: false, code: "ENROLMENT_CODE_INVALID", error: "Send the pairing code." }, { status: 400 })
    const paired = await TaxServerService.enrol(code, { hostname: str(body.hostname), version: str(body.version) })
    if ("refused" in paired) return refusedTaxServer(paired.refused)
    return NextResponse.json({ success: true, data: paired }, { status: 201 })
})
