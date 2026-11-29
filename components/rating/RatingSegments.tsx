const SCALE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

/**
 * A rating's ten segments, those up to its points filled (LATER_CHANGES_PLAN.md
 * §7.6; DESIGN.md §5.5): on a rated task's or obligation's page, and smaller
 * on Home's month of ratings. Read with the points beside them, so hidden
 * from screen readers.
 */
export function RatingSegments({ points, small = false }: { points: number; small?: boolean }) {
    return (
        <span className="ui-rating-segments" data-small={small ? '' : undefined} aria-hidden="true">
            {SCALE.map(n => <span key={n} data-filled={n <= points ? '' : undefined} />)}
        </span>
    )
}

