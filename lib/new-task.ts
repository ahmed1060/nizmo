/** The longest a task's title and description may be, as the server takes them. */
export const TASK_TITLE_MAX = 100
export const TASK_DESCRIPTION_MAX = 1000
/** The longest note handed in with a task's work, as the server takes it (the owner, 10 December). */
export const TASK_NOTE_MAX = 10000

/** The fields of Create task in the order they're in, for the first one wrong to take the focus. */
// No points: they come from the rating once it's done (LATER_CHANGES_PLAN.md §7.6).
export const TASK_FIELDS = ['title', 'description', 'locationId', 'assigneeIds', 'deadline'] as const
