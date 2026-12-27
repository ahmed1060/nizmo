import type { Prisma } from "@prisma/client"
import { nameInArabic } from "@/lib/names"

/**
 * The Arabic names people of one company have now, by their ids. For a row
 * that keeps only the name someone had as it was written, such as a cost or a
 * custody entry: the Arabic goes beside it, for an Arabic page. Someone with
 * no Arabic name, no longer in the company, or a Super Admin has none, and
 * the row's own name is shown.
 */
export async function arabicNames(db: Prisma.TransactionClient, companyId: string | null, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.filter((id): id is string => !!id))]
    if (!companyId || !wanted.length) return new Map()
    const people = await db.user.findMany({
        where: { companyId, id: { in: wanted } },
        select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
    })
    return new Map(people.flatMap(person => {
        const name = nameInArabic(person)
        return name ? [[person.id, name] as const] : []
    }))
}

/**
 * The Arabic names of people a row keeps by their whole English name alone,
 * with no id beside it, such as whom custody passed to: by that name. Only
 * where one person of the company has it, or all who do have the one Arabic
 * name, so nobody is ever called by someone else's.
 */
export async function arabicOfNames(db: Prisma.TransactionClient, companyId: string | null, names: (string | null | undefined)[]): Promise<Map<string, string>> {
    const wanted = new Set(names.filter((name): name is string => !!name?.trim()))
    if (!companyId || !wanted.size) return new Map()
    // The whole name may be split anywhere between its words.
    const firsts = [...wanted].flatMap(name => {
        const words = name.split(" ")
        return words.map((_, i) => words.slice(0, i + 1).join(" "))
    })
    const people = await db.user.findMany({
        where: { companyId, firstName: { in: [...new Set(firsts)] } },
        select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
    })
    const found = new Map<string, string | null>()
    for (const person of people) {
        const name = `${person.firstName} ${person.lastName}`.trim()
        if (!wanted.has(name)) continue
        const arabic = nameInArabic(person)
        found.set(name, found.has(name) && found.get(name) !== arabic ? null : arabic)
    }
    return new Map([...found].flatMap(([name, arabic]) => (arabic ? [[name, arabic] as const] : [])))
}
