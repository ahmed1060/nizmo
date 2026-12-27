import { forShell, type CommandShell, type GuideLine, type GuideStep } from "@/lib/attendance/setup-guide"

/**
 * How to set up the office's tax server (TAX_SERVER_PLAN.md §2), as the
 * approved mockup has it: the steps behind the round "i" on Tax server, the
 * tax agent's README in order. Its lines are the fingerprint guide's
 * (lib/attendance/setup-guide.ts): a sentence, then what's typed in a box of
 * its own, never translated.
 */

/** A line with what the Excel file of logins looks like under it. */
export type TaxGuideLine = GuideLine & { logins?: true }
export type TaxGuideStep = Omit<GuideStep, "lines"> & { lines: TaxGuideLine[] }

/** Where the agent is installed (tax-agent/README.md, Install it). */
const FOLDER = "C:\\Program Files\\Nizmo Tax Agent"
/** Made up, as everything typed here is until it's the office's own. */
export const SAMPLE_LOGIN = { taxNumber: "100200301", username: "delta.tax" }
export const SAMPLE_CODE = "K7QD-2MXP"

/** The guide's page: the company's people's own, or a company's for the Super Admin. */
export const taxGuideHref = (companyId: string, superAdmin: boolean) =>
    superAdmin ? `/dashboard/companies/${encodeURIComponent(companyId)}/settings/tax-server-guide` : "/dashboard/settings/tax-server-guide"

export function taxSetupGuide({ superAdmin, server, shell }: { superAdmin: boolean; server: string; shell: CommandShell }): TaxGuideStep[] {
    const steps: TaxGuideStep[] = [
        {
            key: "office", title: "tax_guide_office_title", who: "tax_guide_office_who", lines: [
                { text: "tax_guide_computer" },
                { text: "tax_guide_logins_file", logins: true },
                { text: "tax_guide_numbers" },
            ],
        },
        {
            key: "install", title: "tax_guide_install_title", who: "tax_guide_server_who", lines: [
                // The Super Admin builds the package; anyone else asks for it.
                { text: superAdmin ? "tax_guide_package_sa" : "tax_guide_package", code: FOLDER },
                { text: shell === "POWERSHELL" ? "tax_guide_folder_ps" : "tax_guide_folder", code: `cd "${FOLDER}"` },
                { text: "tax_guide_setup", code: "nizmo-tax-agent.exe setup" },
            ],
        },
        {
            key: "connect", title: "tax_guide_connect_title", who: "tax_guide_both_who", lines: [
                { text: "tax_guide_add" },
                { text: "tax_guide_enrol", code: `nizmo-tax-agent.exe enrol ${server} ${SAMPLE_CODE}`, wide: true, see: "tax_guide_enrol_see" },
            ],
        },
        {
            key: "clients", title: "tax_guide_clients_title", who: "tax_guide_server_who", lines: [
                { text: "tax_guide_import", code: "nizmo-tax-agent.exe clients import C:\\clients.xlsx", wide: true, see: "tax_guide_import_see" },
                { text: "tax_guide_delete_file" },
                { text: "tax_guide_probe", code: `nizmo-tax-agent.exe probe ${SAMPLE_LOGIN.taxNumber}` },
            ],
        },
        {
            key: "start", title: "tax_guide_start_title", who: "tax_guide_both_who", lines: [
                { text: "tax_guide_source" },
                { text: "tax_guide_check", code: "nizmo-tax-agent.exe check", see: "tax_guide_check_see" },
                { text: "tax_guide_service", code: "nizmo-tax-agent-service.exe install\nnizmo-tax-agent-service.exe start" },
            ],
        },
        {
            key: "wrong", title: "tax_guide_wrong_title", who: "tax_guide_wrong_who", lines: [
                { text: "tax_guide_silent", code: "nizmo-tax-agent-service.exe status" },
                { text: "tax_guide_refused", code: `nizmo-tax-agent.exe clients set ${SAMPLE_LOGIN.taxNumber}` },
                { text: "tax_guide_move" },
            ],
        },
    ]
    return steps.map(step => ({ ...step, lines: step.lines.map(line => (line.code ? { ...line, code: forShell(line.code, shell) } : line)) }))
}
