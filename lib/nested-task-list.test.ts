import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import TasksPage from '@/app/(dashboard)/dashboard/tasks/page'
import { nestedTaskPageKeys } from './nested-task-list'
import type { NestedTaskListGroup } from './nested-task-list'
import { tasksIn } from './work-archive'

const { findMany } = vi.hoisted(() => ({ findMany: vi.fn() }))
vi.mock('next-auth', () => ({
    getServerSession: async () => ({ user: { id: 'me', companyId: 'company', role: 'EMPLOYEE' } }),
}))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: { task: { findMany } } }))
vi.mock('@/lib/services/filter-zone', () => ({ dayRangeIn: async () => undefined, periodIn: async () => null }))
vi.mock('@/lib/services/list.service', () => ({ ListService: {} }))
vi.mock('@/app/(dashboard)/dashboard/tasks/TasksClient', () => ({ default: () => null }))
vi.mock('@/components/AccessDenied', () => ({ default: () => null }))

const date = new Date('2026-12-13T09:00:00Z')
const person = { id: 'me', firstName: 'Mona', lastName: 'Adel' }
const root = {
    id: 'root-private-id', nestedUnderTaskId: null, title: 'Original task', status: 'APPROVED', companyId: 'company',
    createdAt: date, updatedAt: date, deadline: date, nestedFinishedAt: null, assignees: [person], _count: { nestedTasks: 1 },
}
const child = { ...root, id: 'child', nestedUnderTaskId: root.id, title: 'Linked task', status: 'PENDING' }
const other = { ...root, id: 'other' }
type List = ReactElement<{ tasks: { id: string; group?: NestedTaskListGroup }[]; total: number }>

describe('nested tasks on the Tasks list', () => {
    beforeEach(() => findMany.mockReset())

    it('counts a group once before splitting the ordered tasks across pages', () => {
        const nextChild = { ...child, id: 'child-2' }
        const ordered = [child, other, root, nextChild]
        expect(nestedTaskPageKeys(ordered, 0, 1)).toEqual({ pageKeys: [child], total: 2 })
        expect(nestedTaskPageKeys(ordered, 1, 1)).toEqual({ pageKeys: [other], total: 2 })
    })

    it('finds a whole visible group through a search matching only a linked task', async () => {
        findMany.mockResolvedValueOnce([child]).mockResolvedValueOnce([child]).mockResolvedValueOnce([root, child])
        const page = await TasksPage({ searchParams: Promise.resolve({ search: child.title }) }) as List
        expect(page.props.total).toBe(1)
        expect(page.props.tasks).toHaveLength(1)
        expect(page.props.tasks[0].group).toMatchObject({
            original: { id: root.id, title: root.title, createdAt: date, finishedAt: null },
            members: [{ id: root.id, status: root.status }, { id: child.id, status: child.status }],
        })
        const scope = { companyId: 'company', AND: [{ assignees: { some: { id: 'me' } } }] }
        expect(findMany.mock.calls[0][0].where).toEqual({ ...scope, AND: [...scope.AND, tasksIn(false)], title: { contains: child.title, mode: 'insensitive' } })
        expect(findMany.mock.calls[2][0].where.AND[0]).toEqual(scope)
    })

    it('recognizes a group when the original is the only task the viewer can see', async () => {
        findMany.mockResolvedValueOnce([root]).mockResolvedValueOnce([root]).mockResolvedValueOnce([])
        const page = await TasksPage({ searchParams: Promise.resolve({}) }) as List
        const [row] = page.props.tasks
        expect(row.group).toMatchObject({
            original: { id: root.id, title: root.title },
            members: [{ id: root.id }],
        })
        expect(row).not.toHaveProperty('_count')
    })

    it('omits the original and its metadata for someone who only sees a linked task', async () => {
        findMany.mockResolvedValueOnce([child]).mockResolvedValueOnce([child]).mockResolvedValueOnce([child])
        const page = await TasksPage({ searchParams: Promise.resolve({}) }) as List
        const [row] = page.props.tasks
        expect(row.group).toMatchObject({ original: null, members: [{ id: child.id }] })
        expect(JSON.stringify(row)).not.toContain(root.id)
        expect(row).not.toHaveProperty('nestedUnderTaskId')
    })
})
