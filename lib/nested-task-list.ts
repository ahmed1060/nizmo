import type { PersonNames } from '@/lib/names'

export type NestedTaskListMember = {
    id: string
    title: string
    status: string
    assignees: PersonNames[]
}

export type NestedTaskListGroup = {
    original: { id: string; title: string; createdAt: Date; finishedAt: Date | null } | null
    members: NestedTaskListMember[]
}

type TaskKey = { id: string; nestedUnderTaskId: string | null }

/** The first matching task in list order supplies the group's place before pagination. */
export function nestedTaskPageKeys<T extends TaskKey>(ordered: T[], skip: number, limit: number) {
    const groups = new Map<string, T>()
    for (const task of ordered) {
        const key = task.nestedUnderTaskId ?? task.id
        if (!groups.has(key)) groups.set(key, task)
    }
    return { pageKeys: [...groups.values()].slice(skip, skip + limit), total: groups.size }
}
