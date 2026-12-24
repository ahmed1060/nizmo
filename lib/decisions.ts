import type { TranslationKey } from "@/lib/translations"

/** What can wait for someone's decision, in the order it's shown. */
export const DECISION_KEYS = [
    "taskReviews", "obligationApprovals", "taskRequests", "requests", "expenses", "clientExpenses", "clientFees",
    "facePhotos", "taskRatings", "obligationRatings",
] as const
export type DecisionKey = typeof DECISION_KEYS[number]

/** What each queue that waits for a decision is called, on Home and in the company reports. */
export const DECISION_LABELS: Record<DecisionKey, TranslationKey> = {
    taskReviews: "pending_task_reviews",
    obligationApprovals: "obligation_approvals",
    taskRequests: "task_requests",
    requests: "home_employee_requests",
    expenses: "home_employee_expenses",
    clientExpenses: "client_expenses_title",
    clientFees: "client_fees_title",
    facePhotos: "home_face_photos",
    taskRatings: "rating_waiting_tasks",
    obligationRatings: "rating_waiting_obligations",
}
