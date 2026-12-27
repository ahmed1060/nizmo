import { ApiResponse } from "@/lib/api-response"
import { CompanyService } from "@/lib/services/company.service"
import { can, type Actor } from "@/lib/permissions/can"
import { maySettings, type SettingsExposure } from "@/lib/company-settings-access"

/**
 * Who sets a company's tax server up (TAX_SERVER_PLAN.md): the Super Admin
 * always; anyone else only where the Super Admin lets the company set its own
 * up, and only holding Set up the tax server. The section is on the Client
 * portal settings tab, which is there only for a package with the portal.
 * Seeing it is changing it, as for fingerprint terminals.
 */
export function mayTaxServer(actor: Actor, company: SettingsExposure): boolean {
    if (!maySettings(actor, company, "client_portal", "view")) return false
    if (actor.role === "SUPER_ADMIN") return true
    return company.taxServerSetupByCompany === true && can(actor, "tax.manage_server", { companyId: company.id })
}

/** Null when this person may set this company's tax server up; otherwise the response: 404, as if absent. */
export async function denyTaxServer(session: any, companyId: string | null) {
    if (!companyId) return ApiResponse.badRequest("companyId is required")
    const company = await CompanyService.settingsExposure(companyId)
    if (!company) return ApiResponse.notFound("Company not found")
    return mayTaxServer(session.user, company) ? null : ApiResponse.notFound()
}
