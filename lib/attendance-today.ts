import type { PersonNames } from "@/lib/names"

/**
 * What Home says of today's attendance (LATER_CHANGES_PLAN.md §7.74), for the
 * server that counts it and the browser that shows it: no database here.
 * lib/services/attendance-today.service.ts reads it.
 */

/** How many of those due today have come, are away, and haven't punched yet. */
export type TeamToday = { came: number; onLeave: number; onMission: number; notYet: number }
/** Which of those numbers someone is in. */
export type TodayKind = keyof TeamToday
/** Someone in one of them, with their first punch's wall-clock time, "2026-12-24T08:52:00", for those who came. */
export type TodayPerson = PersonNames & { id: string; at: string | null }
export type TodayNames = { date: string; people: Record<TodayKind, TodayPerson[]> }
