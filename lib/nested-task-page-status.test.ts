import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ReactElement } from "react"
import TaskDetailPage from "@/app/(dashboard)/dashboard/tasks/[id]/page"

const { findUnique, findMany, updateMany } = vi.hoisted(() => ({
    findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(),
}))
vi.mock("next-auth", () => ({
    getServerSession: async () => ({ user: { id: "assignee", role: "EMPLOYEE", companyId: "c1" } }),
}))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/prisma", () => ({ prisma: { task: { findUnique, findMany, updateMany } } }))
vi.mock("@/lib/security", () => ({ verifyResourceAccess: async () => true }))
vi.mock("@/lib/services/rating.service", () => ({ RatingService: {} }))
vi.mock("@/app/(dashboard)/dashboard/tasks/[id]/client", () => ({ default: () => null }))
vi.mock("@/app/(dashboard)/dashboard/tasks/[id]/NestedTaskPage", () => ({ default: () => null }))

const assignee = { id: "assignee", teamLeaderId: null }
const original = {
    id: "original", companyId: "c1", title: "Prepare the filing",
    assignees: [assignee], status: "APPROVED", createdAt: new Date("2026-12-12"),
}
const linked = {
    id: "linked", companyId: "c1", nestedUnderTaskId: original.id, title: "Check the paperwork",
    assignees: [assignee], status: "PENDING", createdAt: new Date("2026-12-12"),
}

async function cards() {
    const page = await TaskDetailPage({ params: Promise.resolve({ id: original.id }) }) as ReactElement<{
        tasks: { id: string; status: string; content: ReactElement<{ task: { status: string } }> }[]
    }>
    return page.props.tasks
}

describe("opening assigned work in a nested task page", () => {
    beforeEach(() => {
        vi.resetAllMocks()
        findUnique.mockResolvedValueOnce(original)
        findMany.mockResolvedValue([linked])
    })

    it("gives the badge and task details the status set by opening the task", async () => {
        updateMany.mockResolvedValue({ count: 1 })
        const [first, second] = await cards()
        expect(first.status).toBe("APPROVED")
        expect(second.status).toBe("IN_PROGRESS")
        expect(second.content.props.task.status).toBe("IN_PROGRESS")
        expect(updateMany).toHaveBeenCalledExactlyOnceWith({
            where: { id: linked.id, status: "PENDING", assignees: { some: { id: assignee.id } } },
            data: { status: "IN_PROGRESS" },
        })
    })

    it("uses the status already committed by another request when it wins the update", async () => {
        updateMany.mockResolvedValue({ count: 0 })
        findUnique.mockResolvedValueOnce({ status: "IN_PROGRESS" })
        const [, second] = await cards()
        expect(second.status).toBe("IN_PROGRESS")
        expect(second.content.props.task.status).toBe("IN_PROGRESS")
    })

    it("never opens a linked task that the assignee cannot see", async () => {
        findMany.mockResolvedValue([{ ...linked, assignees: [{ id: "someone-else", teamLeaderId: null }] }])
        expect((await cards()).map(card => card.id)).toEqual([original.id])
        expect(updateMany).not.toHaveBeenCalled()
    })
})
