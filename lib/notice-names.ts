import type { NoticeParam } from "@/lib/notice"
import { nameIn, personName, type PersonNames, type TwoLanguages } from "@/lib/names"

/**
 * A name inside a notification, kept in both languages, so it reads in the
 * language of whoever opens the bell as the sentence around it does
 * (LATER_CHANGES_PLAN.md §3.1, step 8p; DESIGN.md §5.3). It's the name as it
 * was when the notice was sent, as every detail of one is. A notice sent
 * before keeps the one name it was written with.
 */
export function nameParam(name: TwoLanguages): NoticeParam {
    const [en, ar] = [nameIn("en", name), nameIn("ar", name)]
    return en === ar ? en : { key: "notice_name", params: { en, ar } }
}

/** A person's whole name. */
export function personParam(person: PersonNames | null | undefined): NoticeParam {
    return person ? nameParam({ en: personName(person, "en"), ar: personName(person, "ar") }) : ""
}

/** A person's first name, where a notice calls them by it. */
export function firstNameParam(person: Pick<PersonNames, "firstName" | "firstNameAr"> | null | undefined): NoticeParam {
    return person ? nameParam({ en: person.firstName, ar: person.firstNameAr }) : ""
}

/** A client, as its own name and Arabic one are kept. */
export const clientParam = (client: { name: string; nameAr?: string | null }): NoticeParam => nameParam({ en: client.name, ar: client.nameAr })

/** A company, for the Super Admin, who looks after many. */
export const companyParam = clientParam

/** Whoever is signed in, from their session, which keeps both (lib/names.ts sessionNames): its whole name where that's all it has. */
export function sessionParam(user: Partial<PersonNames> & { name?: string | null }): NoticeParam {
    const { firstName, lastName, firstNameAr, lastNameAr } = user
    return personParam({ firstName: firstName ?? "", lastName: lastName ?? "", firstNameAr, lastNameAr }) || user.name?.trim() || ""
}
