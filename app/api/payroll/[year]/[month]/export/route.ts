import { withStandardHandler } from "@/lib/api-utils"
import { ApiResponse } from "@/lib/api-response"
import { PayrollDeliveryService } from "@/lib/services/payroll-delivery.service"
import { PAYROLL_FILE_TYPE } from "@/lib/payroll-file"
import { resolvePayrollScope, payrollScopeRefusal } from "@/lib/payroll-scope"
import { NextResponse } from "next/server"

/**
 * The register as a file, for whoever actually moves the money: an Excel file
 * in the page's language. ?locale=en|ar, and companyId for the Super Admin.
 *
 * It answers with the file rather than the standard JSON envelope. Refusals
 * still come back as JSON — a caller reading a 404 is a browser, not a
 * spreadsheet.
 */
export const GET = withStandardHandler(async (req, session, _json, { params }) => {
    const query = new URL(req.url).searchParams
    const scope = resolvePayrollScope(
        session.user, "payroll.view",
        query.get('companyId'),
        params.year, params.month,
    )
    if (!scope.ok) return payrollScopeRefusal(scope)

    // Anything but Arabic is English, so the file's name is never built from the address.
    const locale = query.get('locale') === 'ar' ? 'ar' : 'en'

    try {
        const { filename, body } = await PayrollDeliveryService.exportFile(scope.companyId, scope.year, scope.month, locale)
        return new NextResponse(new Uint8Array(body), {
            headers: {
                'Content-Type': PAYROLL_FILE_TYPE,
                // Quoted because the filename carries no spaces today and
                // there is no reason to find out the hard way when it does.
                'Content-Disposition': `attachment; filename="${filename}"`,
                // Somebody downloads this, notices a wrong figure, fixes it and
                // downloads again. A cached copy of the first one is a payment
                // run made from figures that were already corrected.
                'Cache-Control': 'no-store',
            },
        })
    } catch (error: any) {
        if (error.message === 'RUN_NOT_FOUND') return ApiResponse.notFound("No payroll for this month")
        throw error
    }
})
