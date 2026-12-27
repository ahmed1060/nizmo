/** A red dot beside a name: something in it hasn't been opened yet. `label` is what a screen reader says for it. */
export function NewDot({ label }: { label: string }) {
    return <span className="ui-new-dot"><span className="ui-visually-hidden">{label}</span></span>
}
