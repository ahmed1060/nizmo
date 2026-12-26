import type { Can } from '@/lib/useCan'
import type { Module } from '@/lib/features/bundles'

/**
 * What a person's profile shows, and offers, to whoever is looking (a
 * person's profile, part 2, PR 192): each with the permission its route
 * checks, in one place for the view of someone else's and for the form.
 *
 * Some ask what the person is, not what the viewer may do: only an employee
 * has a team leader, an Admin is paid outside payroll, and only the Super
 * Admin acts on an Admin (ROLES_PLAN.md §4.2, rule 7).
 *
 * What the form may change, and so what its save sends, is here too (part
 * 3, PR 193): a field it may not change is shown off, with why under it. How
 * their role may be changed, given or asked for, too (part 4, PR 194).
 *
 * And what the company's package includes: pay is Payroll's and a day off
 * balance Day off's, so neither is shown nor sent where the package leaves
 * them out (DESIGN.md §5.5, Page layout).
 */
export type ProfileAccess = {
    /** Their own profile. */
    own: boolean
    /** Edit, from the view. */
    edit: boolean
    company: boolean
    salary: boolean
    dayOffCredit: boolean
    resetPassword: boolean
    role: boolean
    /** One's own team leader, on one's own profile. */
    ownTeamLeader: boolean
    /** An employee's team leader, to whoever assigns teams. */
    teamLeader: boolean
    status: boolean
    /** Beside their status: ending their contract, or reinstating them. */
    endContract: boolean
    /**
     * When their contract started (LATER_CHANGES_PLAN.md §7.2, PR 425):
     * everyone's with a company, one's own too; never a Super Admin's, who
     * has no contract.
     */
    contractStart: boolean
    /** Beside it: changing it, with its own permission, never one's own, an Admin's by the Super Admin alone. */
    changeContractStart: boolean
    /**
     * Whether they're an owner (LATER_CHANGES_PLAN.md §7.3, PR 426): said on
     * everyone's with a company where they are one; never a Super Admin's.
     */
    owner: boolean
    /** Beside it: removing them from the owners, by an Admin or the Super Admin, never one's own. */
    setOwner: boolean
    /** And adding them, only an Admin (LATER_CHANGES_PLAN.md §7.3, PR 428). */
    addOwner: boolean
    /** Someone else's: one's own is changed in Security settings, with a code. */
    changeEmail: boolean
    /** The Super Admin's alone, as the route takes it. */
    changeUsername: boolean
    changeSalary: boolean
    changeDayOffCredit: boolean
    /** One's own name, on an employee's or a team leader's footing, is asked for, not changed. */
    nameByRequest: boolean
    /**
     * Their names in English and in Arabic (LATER_CHANGES_PLAN.md §3.1, step
     * 4b, PR 403): wherever they're saved here, and one's own asked for,
     * which the request carries (step 4c, PR 404). Not a Super Admin's,
     * whose name is kept once.
     */
    bothNames: boolean
    /** A new password: one's own, or someone else's with the reset permission, as the route sets it. */
    changePassword: boolean
    /**
     * How their role may be changed here: given, by whoever may give one, or
     * asked for, by whoever may only ask (ROLES_PLAN.md §6.12). Never one's
     * own, nor a Super Admin's, and an Admin's only by the Super Admin (§4.2,
     * rule 7).
     */
    changeRole: 'assign' | null
    /**
     * Their WhatsApp number, for their clients, in a card of its own
     * (CLIENT_PORTAL_PLAN.md §7, PR 340): theirs, or whoever's may edit their
     * profile, where the package has the client portal. Never a Super
     * Admin's, who answers for no client.
     */
    whatsapp: boolean
    /** Whether their company's reports are emailed to them (LATER_CHANGES_PLAN.md §7.73): an Admin's own, where the reports go to them, as the card's route says. */
    companyReports: boolean
}

/**
 * Whether the viewer may edit someone's profile: their own, or another's with
 * employees.edit, an Admin's by the Super Admin alone (§4.2, rule 7). Also
 * whether a client's page links to its accountant's profile, where their
 * WhatsApp number is changed (PR 343).
 */
export function editsProfile({ can, viewer, person }: {
    can: Can['can']
    viewer: { id?: string | null; role?: string | null } | null | undefined
    person: { id: string; role: string }
}): boolean {
    const own = !!viewer?.id && person.id === viewer.id
    return own || (can('employees.edit') && (person.role !== 'ADMIN' || viewer?.role === 'SUPER_ADMIN'))
}

/** One's own name on an employee's or a team leader's footing is asked for, not changed, as the route refuses it otherwise (NAME_CHANGE_REQUIRES_ADMIN). */
export function nameAskedFor(own: boolean, role: string): boolean {
    return own && (role === 'EMPLOYEE' || role === 'TEAM_LEADER')
}

/**
 * Whether a profile's form takes both their names (ProfileAccess.bothNames),
 * as it's loaded too: everyone's once their role is known, one's own asked
 * for too, which the request carries (PR 404), but a Super Admin's, kept
 * once (PR 398).
 */
export function keepsBothNames(role: string): boolean {
    return role !== '' && role !== 'SUPER_ADMIN'
}

export function profileAccess({ can, has, viewer, person }: {
    can: Can['can']
    /** Whether the company's package includes a module (useFeatures). */
    has: (module: Module) => boolean
    viewer: { id?: string | null; role?: string | null } | null | undefined
    /** Their role's kind, '' until it's loaded. */
    person: { id: string; role: string }
}): ProfileAccess {
    const own = !!viewer?.id && person.id === viewer.id
    const superAdmin = viewer?.role === 'SUPER_ADMIN'
    const actsOnThem = person.role !== 'ADMIN' || superAdmin
    const paid = !['ADMIN', 'SUPER_ADMIN'].includes(person.role) && person.role !== ''
    const payroll = has('PAYROLL')
    const leave = has('DAY_OFF')
    return {
        own,
        edit: editsProfile({ can, viewer, person }),
        company: superAdmin || person.role === 'SUPER_ADMIN',
        salary: (can('salary.view') || own) && paid && payroll,
        dayOffCredit: (can('dayoff.view') || own) && paid && leave,
        resetPassword: can('employees.reset_password') && !own && actsOnThem,
        role: can('employees.assign_role') && !own,
        ownTeamLeader: own && person.role === 'EMPLOYEE',
        teamLeader: can('employees.assign_team') && !own && person.role === 'EMPLOYEE',
        status: can('employees.change_status') && !own,
        // As its route asks: changing a status doesn't end a contract. Never a
        // Super Admin's, who has none, nor a company to settle with (a
        // person's profile, part 5, PR 195).
        endContract: can('employees.end_contract') && !own && actsOnThem && person.role !== 'SUPER_ADMIN',
        contractStart: person.role !== 'SUPER_ADMIN' && person.role !== '',
        changeContractStart: can('employees.edit_contract_start') && !own && actsOnThem && person.role !== 'SUPER_ADMIN' && person.role !== '',
        owner: person.role !== 'SUPER_ADMIN' && person.role !== '',
        // Only an Admin is an owner, set by an Admin or the Super Admin
        // (LATER_CHANGES_PLAN.md §7.3, PR 428): added only on an Admin's,
        // and taken off anyone who is one, made one before that.
        setOwner: can('employees.set_owner') && !own && (superAdmin || viewer?.role === 'ADMIN') && person.role !== 'SUPER_ADMIN' && person.role !== '',
        addOwner: can('employees.set_owner') && !own && (superAdmin || viewer?.role === 'ADMIN') && person.role === 'ADMIN',
        changeEmail: !own,
        changeUsername: superAdmin,
        changeSalary: can('salary.edit') && !own && paid && payroll,
        changeDayOffCredit: can('dayoff.adjust_credit') && !own && paid && leave,
        nameByRequest: nameAskedFor(own, person.role),
        bothNames: keepsBothNames(person.role),
        // The route refuses anyone else (FORBIDDEN_PASSWORD_RESET), and an Admin's but the Super Admin's.
        changePassword: own || (can('employees.reset_password') && actsOnThem),
        changeRole: own || !actsOnThem || person.role === 'SUPER_ADMIN' || person.role === '' ? null
            : can('employees.assign_role') ? 'assign'
            : null,
        whatsapp: (own || (can('employees.edit') && actsOnThem)) && person.role !== 'SUPER_ADMIN' && person.role !== '',
        // Nobody but an Admin is ever sent one.
        companyReports: own && person.role === 'ADMIN',
    }
}
