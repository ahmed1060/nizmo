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
