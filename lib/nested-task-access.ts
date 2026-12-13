import { can, canCompanyWide, type Actor } from "@/lib/permissions/can"
import { scopesToTeam } from "@/lib/team-scope"

export type ScopedTask = {
    companyId: string | null
    assignees: readonly { id: string; teamLeaderId: string | null }[]
}

export function mayViewNestedTask(actor: Actor, task: ScopedTask): boolean {
    if (actor.role === "SUPER_ADMIN") return true
    if (!actor.companyId || actor.companyId !== task.companyId) return false
    if (task.assignees.some(person => person.id === actor.id)) return true
    if (scopesToTeam(actor, "tasks.view")) {
        return task.assignees.some(person => person.teamLeaderId === actor.id)
    }
    return can(actor, "tasks.view", { companyId: task.companyId })
}

export function mayAddNestedTask(actor: Actor, task: ScopedTask): boolean {
    if (!mayViewNestedTask(actor, task) || !can(actor, "tasks.create")) return false
    return !scopesToTeam(actor, "tasks.create")
        || task.assignees.some(person => person.id === actor.id || person.teamLeaderId === actor.id)
}

export function mayFinishNestedTask(actor: Actor, task: ScopedTask): boolean {
    if (!mayViewNestedTask(actor, task) || !can(actor, "tasks.review")) return false
    if (actor.role === "SUPER_ADMIN") return true
    if (canCompanyWide(actor, "tasks.review")) return !task.assignees.some(person => person.id === actor.id)
    return task.assignees.some(person => person.id === actor.id || person.teamLeaderId === actor.id)
}
