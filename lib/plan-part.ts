import { readFileSync } from "node:fs"

/** The one file every plan is in, a part for each plan that was a file of its own. */
export const MIGHTY_PLAN = "MIGHTY_PLAN.md"

/**
 * A plan's text out of MIGHTY_PLAN.md, for the tests that hold a plan to the
 * code: "ROLES_PLAN.md" gives that part as its own file had it, without the
 * plan's name in front of each heading and the status under it.
 */
export function planPart(name: string): string {
    const all = readFileSync(MIGHTY_PLAN, "utf8")
    const [begin, end] = [`<!-- BEGIN ${name} -->\n`, `<!-- END ${name} -->`]
    const from = all.indexOf(begin)
    const to = all.indexOf(end, from)
    if (from === -1 || to === -1) throw new Error(`${MIGHTY_PLAN} has no part for ${name}`)
    return all.slice(from + begin.length, to)
        .replace(/\n\n> \*\*Status: [^\n]*(\n<!-- -->)?/g, "")
        .replace(/^# Part \d+\. [^:\n]+: /, "# ")
        .split("\n")
        .map(line => /^#{2,6} /.test(line) ? line.replace(` ${name} §`, " ").replace(` ${name}: `, " ") : line)
        .join("\n")
}
