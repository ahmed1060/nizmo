import { describe, it, expect } from "vitest"
import { readFileSync } from "fs"

// The Super Admin's task request list follows the company picked in the
// header, as Requests does (found by Codex on PR 532): the header writes its
// pick to the company context, and the server reads ?companyId.
describe("the task request list and the Super Admin's picked company", () => {
    const client = readFileSync("app/(dashboard)/dashboard/requests/task-requests/TaskRequestsClient.tsx", "utf8")
    const page = readFileSync("app/(dashboard)/dashboard/requests/task-requests/page.tsx", "utf8")

    it("reads the picked company and puts it in the address when it differs", () => {
        expect(client).toContain("const { selectedCompanyId } = useCompany()")
        // Through the list's address, as Requests does, keeping its filters (§7.55).
        expect(client).toContain('if (superAdmin && (selectedCompanyId ?? "") !== (listed.get("companyId") ?? "")) go({ companyId: selectedCompanyId ?? "" })')
    })

    it("is told when the viewer is the Super Admin, and the server reads only their companyId", () => {
        expect(page).toContain('superAdmin={viewer.role === "SUPER_ADMIN"}')
        expect(page).toContain('const companyId = viewer.role === "SUPER_ADMIN" ? params.companyId : undefined')
    })
})
