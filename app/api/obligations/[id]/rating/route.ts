import { rateRoute } from "@/lib/rating-routes"

// Rating everyone on it, at once (LATER_CHANGES_PLAN.md §7.6): RatingService checks who may.
export const POST = rateRoute("OBLIGATION")
