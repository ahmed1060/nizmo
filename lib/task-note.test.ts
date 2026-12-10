import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { TASK_NOTE_MAX } from "./new-task"

/**
 * The note handed in with a task's work: up to 10,000 characters (the owner,
 * 10 December), the same on the form and on the server.
 */
describe("a task's hand-in note", () => {
    it("may be 10,000 characters", () => {
        expect(TASK_NOTE_MAX).toBe(10000)
    })

    it("is held to it by the server, not to a number of its own", () => {
        const route = readFileSync("app/api/tasks/[id]/submit/route.ts", "utf8")
        expect(route).toContain("note.length > TASK_NOTE_MAX")
        expect(route).not.toMatch(/note\.length > \d/)
    })

    it("is held to it by the form, which counts it against the same number", () => {
        const form = readFileSync("components/TaskSubmissionForm.tsx", "utf8")
        expect(form).toContain('name="note" dir="auto" rows={3} maxLength={TASK_NOTE_MAX}')
        expect(form).toContain("num(TASK_NOTE_MAX)")
    })
})
