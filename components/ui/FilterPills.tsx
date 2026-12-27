/**
 * Filter pills (DESIGN.md §5.5): a few kinds a short list is narrowed to, all
 * in view on its heading, one picked at a time and All first. For a list
 * whose filter bar would be this one choice.
 */
export function FilterPills<V extends string>({ label, items, value, onChange }: {
    /** What they choose, for screen readers. */
    label: string
    items: { value: V; label: string }[]
    value: V
    onChange: (value: V) => void
}) {
    return (
        <div role="group" aria-label={label} className="ui-filter-pills">
            {items.map(item => (
                <button key={item.value} type="button" className="ui-filter-pill" aria-pressed={item.value === value}
                    onClick={() => { if (item.value !== value) onChange(item.value) }}>{item.label}</button>
            ))}
        </div>
    )
}
