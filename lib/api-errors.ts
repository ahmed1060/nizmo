import { TASK_COSTS_AT_ONCE_MAX } from "@/lib/task-costs"
import type { Locale } from "@/lib/translations"
import { REFUSALS_AR } from "@/lib/api-errors-ar"
import { PASSWORD_RULES_REFUSAL } from "@/lib/password-rules"

/**
 * Refusals a service throws as a code, with the answer the person gets.
 *
 * A route answers the codes it knows itself. One that reaches the handler
 * unanswered used to become a 500, "we couldn't complete that action", with
 * an error reference, and was logged as a system fault. For an ordinary
 * refusal (leave on a day already asked for, a twenty-first attachment) that
 * is the wrong answer: the person did nothing wrong that a retry would fix,
 * and wasn't told what to change. withStandardHandler answers these instead.
 *
 * lib/api-errors.test.ts fails on any code a service throws that neither a
 * route nor this map answers, other than the few listed there as faults.
 */
export const KNOWN_REFUSALS: Record<string, { status: 400 | 403 | 404 | 409; message: string }> = {
    // Rating finished work (LATER_CHANGES_PLAN.md §7.6).
    WORK_REVERT_NOT_ALLOWED: { status: 403, message: "Only someone who may send back everyone's work, and isn't on it, can do this." },
    WORK_REVERT_REASON_NEEDED: { status: 400, message: "Give a reason of up to 500 characters to send this work back." },
    WORK_REVERT_STATUS: { status: 409, message: "This work can't be sent back from its current status." },
    WORK_REVERT_ACTION_REQUIRED: { status: 409, message: "Use Return to in progress and give a reason to send this work back." },
    WORK_REVERT_TASK_PAID: { status: 409, message: "A task with paid costs can't be sent back." },
    WORK_REVERT_OVERDUE: { status: 409, message: "The deadline has passed. Use Extend deadline if it's available." },
    WORK_REVERT_DEADLINE_NEEDED: { status: 409, message: "Choose a new deadline to send this work back." },
    WORK_HAND_IN_ALREADY_RECORDED: { status: 409, message: "This hand-in is already recorded." },
    WORK_RESUBMISSION_SELECTION: { status: 409, message: "Choose at least one current assignee who can be asked to resubmit." },
    WORK_HAND_INS_PENDING: { status: 409, message: "Wait for all required hand-ins before approving this work." },
    WORK_HAND_IN_NOTE_TOO_LONG: { status: 400, message: "A hand-in note can have at most 10,000 characters." },
    RATING_NOT_ALLOWED: { status: 403, message: "Only someone who may rate everyone on it, and isn't on it, can rate this." },
    RATING_NOT_AWAITING: { status: 409, message: "It was rated meanwhile, or it changed. The page shows it as it is now." },
    RATINGS_NOT_EVERYONE: { status: 400, message: "Rate each person on it, once." },
    RATING_POINTS_INVALID: { status: 400, message: "Points are a whole number from 1 to 10." },
    RATING_TAGS_INVALID: { status: 400, message: "Pick only the tags offered for those points." },
    RATING_NOTE_NEEDED: { status: 400, message: "A note is needed for 4 points or fewer, so they know what to improve." },
    RATING_NOTE_TOO_LONG: { status: 400, message: "A note can be at most 1,000 characters." },
    OBLIGATION_AWAITING_RATING: { status: 409, message: "This obligation is approved and waiting for its rating, so it can't be changed." },
    OBLIGATION_RATED_BY_APPROVING: { status: 400, message: "An obligation waits for its rating once it's approved. Approve it instead." },
    // Answered by its route with the days it may be asked for (LATER_CHANGES_PLAN.md §7.4, 4a); this, where it isn't.
    DAY_OFF_OUT_OF_RANGE: { status: 400, message: "Leave can't be asked for on that day. Pick one of the days the calendar offers." },
    PERMISSION_OUT_OF_RANGE: { status: 400, message: "Permission hours can't be asked for on that day. Pick one of the days the calendar offers." },
    // Owners have no attendance (LATER_CHANGES_PLAN.md §7.3, step 3b1).
    OWNER_NO_ATTENDANCE: { status: 409, message: "Owners have no attendance, so there's nothing to ask for on those days." },
    OVERLAPPING_REQUEST: { status: 409, message: "You already have a leave request for that day." },
    ATTACHMENT_LIMIT_EXCEEDED: { status: 400, message: "A task or obligation can have at most 20 attachments." },
    COST_LIMIT_EXCEEDED: { status: 400, message: `Costs added at once can total at most ${TASK_COSTS_AT_ONCE_MAX.toLocaleString("en-US")}.` },
    // A task's costs, each a row of its own (CLIENTS_PLAN.md §4.4, §4.5).
    COST_DESCRIPTION_TOO_LONG: { status: 400, message: "A cost's description can be at most 200 characters." },
    // Client charges (CLIENTS_PLAN.md §6).
    CHARGE_NOT_FOUND: { status: 404, message: "That charge isn't there any more. Refresh the page to see the list as it is now." },
    CHARGE_COLLECTED: { status: 409, message: "This charge has been collected from the client, so it can't be changed. Mark it uncollected first." },
    CHARGE_NOT_CHARGED: { status: 409, message: "This cost isn't charged to the client. Charge it to the client first to set its service fee." },
    CHARGE_FEE_INVALID: { status: 400, message: "A service fee is an amount from 0 to 1,000,000." },
    CHARGE_TOTAL_BELOW_PAID: { status: 400, message: "The total can't be less than what was paid." },
    CHARGE_TICK_INVALID: { status: 400, message: "Say whether the cost is charged to the client." },
    CLIENT_HAS_COLLECTED_CHARGES: { status: 409, message: "Some of this task's charges were collected from its client, so its client can't change. Mark them uncollected first." },
    COST_CHARGE_COLLECTED: { status: 409, message: "This cost's charge was collected from the client, so it can't be removed." },
    CHARGE_CLIENT_REQUIRED: { status: 400, message: "Charges are marked collected from one client's page at a time." },
    CHARGE_CONFIRMATION_REQUIRED: { status: 400, message: "Confirm the charges to collect, as their client's page lists them." },
    CHARGE_LIST_CHANGED: { status: 409, message: "The charges to collect changed since you looked. Here they are as they are now." },
    CHARGE_NOT_COLLECTED: { status: 409, message: "This charge hasn't been collected, so there's nothing to undo." },
    // A client's statement (CLIENTS_PLAN.md §6.9).
    STATEMENT_CLIENT_REQUIRED: { status: 400, message: "Say which client the statement is for." },
    CLIENT_EXPENSE_FORBIDDEN: { status: 403, message: "You do not have permission to manage these client charges." },
    CLIENT_EXPENSE_FEE_INVALID: { status: 400, message: "Enter a fee of zero or more with up to two decimal places." },
    CLIENT_EXPENSE_ISSUE_REQUIRED: { status: 409, message: "Issue the client statement before recording collection." },
    CLIENT_EXPENSE_LOCKED: { status: 409, message: "This charge is locked by company policy or statement issue." },
    CLIENT_EXPENSE_REASON_REQUIRED: { status: 400, message: "Enter a correction reason." },
    // Recurring client fees (LATER_CHANGES_PLAN.md §7.61).
    CLIENT_FEE_FORBIDDEN: { status: 403, message: "You do not have permission to manage recurring fees." },
    CLIENT_FEE_NOT_FOUND: { status: 404, message: "Recurring fee not found." },
    CLIENT_FEE_CHANGED: { status: 409, message: "This recurring fee was changed meanwhile. It's shown as it is now." },
    CLIENT_FEE_LOCKED: { status: 409, message: "This recurring fee can't add any more, so it can't be changed." },
    CLIENT_FEE_FREQUENCY_INVALID: { status: 400, message: "Choose how often the fee is added." },
    CLIENT_FEE_DAY_INVALID: { status: 400, message: "Choose a day from 1 to 28." },
    CLIENT_FEE_START_INVALID: { status: 400, message: "Choose the month the fee starts in." },
    CLIENT_STATEMENT_CHANGED: { status: 409, message: "The statement changed. Review it before issuing it." },
    STATEMENT_COMPANY_WIDE: { status: 403, message: "A client's statement lists all its charges, so it's for whoever sees all the company's charges." },
    STATEMENT_TOO_MANY: { status: 400, message: "This period has more than 200 charges, more than one statement holds. Pick a shorter period." },
    // Cash advances (CLIENTS_PLAN.md §7).
    CASH_ACCOUNT_NOT_FOUND: { status: 404, message: "That cash account is not available." },
    CASH_ACCOUNT_INPUT_INVALID: { status: 400, message: "Enter a valid title, amount and account details." },
    CASH_ACCOUNT_FUNDING_INVALID: { status: 400, message: "Choose a valid funding source and enter a title for a cash account transfer." },
    CASH_ACCOUNT_SOURCE_REQUIRED: { status: 400, message: "Choose where this is paid from: a cash account your role may use, or your own custody if your role has Hold custody." },
    CASH_ADVANCE_CANNOT_HOLD: { status: 409, message: "This person's role doesn't have Hold custody, so they can't be given custody." },
    CASH_ACCOUNT_REVERSAL_SPENT: { status: 409, message: "This person no longer holds all of this amount, so it can't be reversed." },
    CASH_ACCOUNT_BALANCE_CHANGED: { status: 409, message: "The funding balance changed. Review the new balance before confirming again." },
    CASH_ACCOUNT_REQUEST_REUSED: { status: 409, message: "This request ID was already used for another transaction." },
    CASH_ACCOUNT_NAME_TAKEN: { status: 409, message: "A cash account already has this name." },
    CASH_ACCOUNT_ROLE_INVALID: { status: 400, message: "Select roles from this company." },
    CASH_ACCOUNT_TRANSFER_MISSING: { status: 409, message: "The original custody transfer is unavailable." },
    CASH_ACCOUNT_ALREADY_REVERSED: { status: 409, message: "This custody transfer has already been reversed." },
    CASH_ADVANCE_COMPANY_REQUIRED: { status: 400, message: "Pick a company to see its custody." },
    CASH_ADVANCE_NOT_FOUND: { status: 404, message: "That custody isn't there. Refresh the page to see it as it is now." },
    CASH_ADVANCES_OFF: { status: 403, message: "This company doesn't use custody." },
    CASH_ADVANCE_KIND_INVALID: { status: 400, message: "Say whether custody is given, returned or corrected." },
    CASH_ADVANCE_AMOUNT_INVALID: { status: 400, message: "An amount is from 0.01 to 1,000,000." },
    CASH_ADVANCE_SETTLEMENT_INVALID: { status: 400, message: "The settlement must be no more than the amount the company owes." },
    CUSTODY_BALANCE_CHANGED: { status: 409, message: "The running custody balance changed. Review it before confirming." },
    CASH_ADVANCE_DATE_INVALID: { status: 400, message: "Pick the day the money changed hands: today or before." },
    CASH_ADVANCE_NOTE_TOO_LONG: { status: 400, message: "A note can be at most 500 characters." },
    CASH_ADVANCE_REASON_REQUIRED: { status: 400, message: "Say why the balance is corrected." },
    CASH_ADVANCE_PHOTO_INVALID: { status: 400, message: "That photo of the hand-over can't be used. Attach it again." },
    CASH_ADVANCE_NOT_AT_WORK: { status: 409, message: "Custody is given only to someone at work in the company." },
    CASH_ADVANCE_MORE_THAN_HELD: { status: 409, message: "That's more than they hold." },
    CASH_ADVANCE_BELOW_ZERO: { status: 409, message: "That would take their balance below zero." },
    CASH_ADVANCE_FOR_INVALID: { status: 400, message: "That task or client can't be picked here." },
    CASH_ADVANCE_FOR_OFF: { status: 409, message: "Custody for a task or a client is switched off, so this can only be given as running custody." },
    CASH_ADVANCES_PURPOSE_HELD: { status: 409, message: "Custody for a task or a client can't be switched off while anyone has custody for one." },
    CASH_ADVANCE_NOT_ON_TASK: { status: 409, message: "Custody for a task goes only to someone on it." },
    CASH_ADVANCE_TASK_DONE: { status: 409, message: "That task is decided already, so no custody is given for it." },
    CASH_ADVANCE_CLIENT_ARCHIVED: { status: 409, message: "That client is archived, so no custody is given for them." },
    CASH_ADVANCE_NOTHING_HELD: { status: 409, message: "They hold nothing for that any more. Refresh the page to see it as it is now." },
    CASH_ADVANCE_ALREADY_CONFIRMED: { status: 409, message: "You've already confirmed receiving this custody." },
    CASH_ADVANCE_CHANGED: { status: 409, message: "Their custody changed while the settlement was worked out. Look at the settlement again, then end the contract." },
    // Transfer task, where someone left off holds money for the task (CLIENTS_PLAN.md §7.9, 7h).
    TRANSFER_HELD_RECEIVER_REQUIRED: { status: 400, message: "Someone taken off this task holds custody money for it. Pick who on the task takes it." },
    TRANSFER_HELD_RECEIVER_INVALID: { status: 400, message: "Whoever takes the money held for this task has to be someone it's transferred to." },
    // Transfer task, moving the task itself to its new people (task transfer in place).
    TASK_NOT_TRANSFERABLE: { status: 409, message: "Only a task that's pending or in progress can be transferred." },
    TRANSFER_EMPTY: { status: 400, message: "A task can't be left with nobody. Pick at least one person to carry on with it." },
    TRANSFER_NO_CHANGE: { status: 400, message: "Those are the people the task already has. Add or remove someone to transfer it." },
    TRANSFER_ASSIGNEE_NOT_AT_WORK: { status: 409, message: "A task can be transferred only to someone at work. Someone picked is archived, suspended or not active." },
    TRANSFER_REASON_TOO_LONG: { status: 400, message: "The reason for the transfer can be at most 500 characters." },
    TRANSFER_EXTENSION_REQUIRED: { status: 400, message: "This task's deadline has passed. Extend it by 1 to 30 days to transfer it." },
    TRANSFER_EXTENSION_FORBIDDEN: { status: 403, message: "This task's deadline has passed. Only someone who may extend its deadline can transfer it now." },
    // The part someone taken off a task hands in (task transfer in place, PR 2).
    PART_ACTION_INVALID: { status: 400, message: "Hand in a part, or approve, return or close one, for someone taken off this task." },
    PART_REASON_NEEDED: { status: 400, message: "Give a reason of up to 500 characters to return this part." },
    NOT_A_FORMER_ASSIGNEE: { status: 409, message: "That person isn't among those taken off this task." },
    PART_REVIEW_FORBIDDEN: { status: 403, message: "Only someone who may review this person's work can decide their part." },
    PART_STATUS_CHANGED: { status: 409, message: "This part has changed since you looked. Refresh the page to see it as it is now." },
    PART_LOCKED: { status: 409, message: "This part was handed in or approved, so its costs can't be changed." },
    FORMER_PARTS_PENDING: { status: 409, message: "Someone taken off this task has costs on it still to settle. Approve or close their part first." },
    PART_NOT_APPROVED: { status: 409, message: "This person's share waits until their part is approved." },
    PART_COSTS_UNRECONCILED: { status: 409, message: "This person's costs on the task don't match their share, so their part can't be marked paid here. Open Employee Costs to review them." },
    CASH_ADVANCE_STILL_HELD: { status: 409, message: "This person has an outstanding custody balance. Clear it before deleting them for good." },
    COST_NAMES_NONE_SAVED: { status: 409, message: "Cost names can only be kept to the saved list once it has one. Add cost names on the Saved lists page first." },
    COST_NAME_NOT_ON_LIST: { status: 400, message: "This company names costs from its saved list only. Pick a name from it." },
    CASH_ADVANCES_HELD: { status: 409, message: "Custody can't be switched off while custody balances are outstanding." },
    // A company's high-risk switch while the Super Admin has it off for every company (ROLES_PLAN.md §6.15).
    HIGH_RISK_OFF_FOR_ALL: { status: 409, message: "Turned off by the Super Admin. Only the Super Admin can turn it on again." },
    TASK_HAS_CHARGES: { status: 409, message: "This task's costs are charged to its client, so it can't be deleted. Mark them not charged to the client first." },
    COST_RECEIPT_INVALID: { status: 400, message: "A cost's receipt couldn't be saved. Remove the cost, and add it again with its photo." },
    COST_ALREADY_PAID: { status: 409, message: "This person's costs on this task are paid, so this one can't be removed." },
    // The saved lists of cost names and task titles (CLIENTS_PLAN.md §5).
    LIST_KIND_INVALID: { status: 400, message: "That isn't one of the saved lists." },
    LIST_NAME_NOT_FOUND: { status: 404, message: "That name isn't on the list." },
    LIST_NAME_FORBIDDEN: { status: 403, message: "You don't have permission to do that." },
    LIST_NAME_REQUIRED: { status: 400, message: "Type the name first." },
    LIST_NAME_TOO_SHORT: { status: 400, message: "That name is too short: a task's title takes at least 3 characters." },
    LIST_NAME_TOO_LONG: { status: 400, message: "That name is too long: a task's title takes up to 100 characters, a cost's name up to 200." },
    LIST_NAME_TAKEN: { status: 409, message: "That name is already on the list. Merge the two instead." },
    LIST_NAME_ARCHIVED: { status: 409, message: "That name is archived. Whoever manages the lists can restore it on the Saved lists page." },
    LIST_MERGE_SELF: { status: 400, message: "Pick another name to merge it into." },
    COMPANY_NOT_FOUND: { status: 404, message: "Company not found." },
    COMPLETED_REQUEST_STATUS_LOCKED: { status: 400, message: "A completed request can't go back to pending or in progress." },
    INVALID_ITEM_TYPE: { status: 400, message: "Unknown item type." },
    NOTE_NOT_FOUND: { status: 404, message: "Note not found." },
    // A client's records (lib/services/record.service.ts).
    RECORD_NOT_FOUND: { status: 404, message: "Record not found." },
    RECORD_SECTION_NOT_FOUND: { status: 404, message: "Section not found." },
    RECORD_SECTION_TAKEN: { status: 409, message: "This client already has a section with that name." },
    RECORD_FILE_INVALID: { status: 400, message: "Attach files by uploading them here." },
    RECORD_CHANGED: { status: 409, message: "Someone changed this record's files since you opened it. Close it and open it again to see them." },
    RECORD_FORBIDDEN: { status: 403, message: "You don't have permission to do that." },
    RECORD_RENEWAL_OPEN: { status: 409, message: "This record already has a renewal under way." },
    RECORD_NOT_AWAITING_ISSUE: { status: 409, message: "This record isn't awaiting its renewed document." },
    RECORD_RENEWAL_INVALID: { status: 400, message: "Give the new expiry date and attach the new file." },
    CLIENT_NOT_FOUND: { status: 404, message: "Client not found." },
    TAX_CLIENT_REQUIRED: { status: 400, message: "Say which client's tax position to read." },
    TAX_VIEW_REQUIRED: { status: 403, message: "You may not see clients' tax position." },
    // Saving the tax portal's file (CLIENT_PORTAL_PLAN.md §4.1; lib/services/tax-claim.service.ts).
    TAX_MANAGE_REQUIRED: { status: 403, message: "You may not update clients' tax position." },
    // Not what a check screen sends: a claim that isn't right or isn't open, a number twice, a day that isn't one.
    TAX_UPLOAD_INVALID: { status: 400, message: "Something in this file's claims isn't right, so nothing was saved. Check the file again." },
    TAX_TOO_MANY_CLAIMS: { status: 400, message: "A file can have up to 2,000 claims." },
    TAX_DAY_AFTER_TODAY: { status: 400, message: "The day the figures are from can't be after today." },
    // Another file was saved for the client since this one's check screen read its claims.
    TAX_CLAIMS_CHANGED: { status: 409, message: "This client's claims changed since the file was checked. Check the file again." },
    // The file's company is neither the client's name nor the one its last file named.
    TAX_FILE_OTHER_COMPANY: { status: 409, message: "This file names another company. Confirm it's this client's file to save it." },
    // A client's people who sign in to the client portal (CLIENT_PORTAL_PLAN.md §5.2; lib/services/client-account.service.ts).
    CLIENT_ACCOUNTS_MANAGE_REQUIRED: { status: 403, message: "You may not manage who signs in for a client." },
    // A client's responsible accountant (CLIENT_PORTAL_PLAN.md §7, PR 343).
    CLIENTS_EDIT_REQUIRED: { status: 403, message: "You may not edit clients." },
    CLIENTS_PICK_ACCOUNTANT_REQUIRED: { status: 403, message: "You may not pick a client's responsible accountant." },
    ACCOUNTANT_CLIENT_REQUIRED: { status: 400, message: "Say which client's responsible accountant this is." },
    ACCOUNTANT_PERSON_INVALID: { status: 400, message: "Pick one of the company's people, or no one." },
    ACCOUNTANT_NOT_IN_COMPANY: { status: 400, message: "Only one of the client's company's people can be its responsible accountant." },
    ACCOUNTANT_CONTRACT_ENDED: { status: 409, message: "This person's contract has ended, so they can't be the responsible accountant." },
    CLIENT_PERSON_CLIENT_REQUIRED: { status: 400, message: "Say which client the person is for." },
    CLIENT_PERSON_NAME_REQUIRED: { status: 400, message: "The person's name is needed." },
    CLIENT_PERSON_NAME_TOO_LONG: { status: 400, message: "A name can have up to 100 characters." },
    CLIENT_PERSON_EMAIL_INVALID: { status: 400, message: "That doesn't look like an email address." },
    // One email, one account: a person's, a Super Admin's or anyone's client account's (§5.1).
    CLIENT_PERSON_EMAIL_IN_USE: { status: 409, message: "Someone already has this email." },
    CLIENT_PEOPLE_FULL: { status: 409, message: "A client can have up to 20 people who sign in." },
    // Removed by somebody else since the list was read, or never this company's.
    CLIENT_PERSON_NOT_FOUND: { status: 404, message: "This person isn't among the client's people any more." },
    // The language a person is invited in (PR 325).
    CLIENT_PERSON_LANGUAGE_INVALID: { status: 400, message: "A person can be invited in Arabic or English." },
    // Sent again to someone who has set their password since: they sign in, or use Forgot password.
    CLIENT_PERSON_ACTIVE: { status: 409, message: "This person has set their password, so there's no invitation to send again." },
    CLIENT_INVITATION_JUST_SENT: { status: 409, message: "This person's invitation was sent less than 2 minutes ago and may still be on its way. Please try again in 2 minutes." },
    // Setting a password from an invitation (CLIENT_PORTAL_PLAN.md §5.2; lib/services/client-invitation.service.ts).
    // The page says each in its own words, in the reader's language.
    INVITATION_TOKEN_REQUIRED: { status: 400, message: "This isn't an invitation's link." },
    // Never made, used, replaced, or the person removed: not told apart.
    INVITATION_UNKNOWN: { status: 404, message: "This link doesn't work any more. Ask the office for a new invitation." },
    INVITATION_EXPIRED: { status: 409, message: "This invitation has expired. Ask the office for a new one." },
    INVITATION_CLOSED: { status: 403, message: "The office's portal isn't open to you now. Please contact the office." },
    INVITATION_PASSWORD_LONG: { status: 400, message: "A password can have up to 72 characters." },
    INVITATION_PASSWORD_MISMATCH: { status: 400, message: "The two passwords aren't the same." },
    // Change password in the client's area (CLIENT_PORTAL_PLAN.md §5.3; lib/client-password-change.ts).
    // The page says each in its own words; app/api/portal/password answers a
    // wrong current password and too many tries itself.
    CURRENT_PASSWORD_MISSING: { status: 400, message: "Your current password is needed to set a new one." },
    NEW_PASSWORD_LONG: { status: 400, message: "A password can have up to 72 characters." },
    NEW_PASSWORD_MISMATCH: { status: 400, message: "The two passwords aren't the same." },
    // A password one chooses for oneself that breaks a rule (lib/password-rules.ts,
    // LATER_CHANGES_PLAN.md §7.60); the answer names the rules broken beside it.
    PASSWORD_RULES: { status: 400, message: PASSWORD_RULES_REFUSAL },
    // Removed since its session was checked, or invited and never set: its session ends at its next check.
    CLIENT_ACCOUNT_GONE: { status: 404, message: "This account isn't there any more." },
    // Archived rather than given new work (CLIENTS_PLAN.md §4.3).
    CLIENT_ARCHIVED: { status: 400, message: "This client is archived. Restore it on the Clients page first." },
    // Deleted for good from the archive only, and only where no task or
    // record holds it (CLIENT_PORTAL_PLAN.md §3.6).
    CLIENT_NOT_ARCHIVED: { status: 409, message: "Only an archived client can be deleted permanently. Archive it first." },
    CLIENT_IN_USE: { status: 409, message: "This client has tasks, obligations or records, so it stays in the archive." },
    // The places tasks happen at (lib/services/location.service.ts); a
    // check-in place's are LOCATION_*, below.
    TASK_LOCATION_NOT_FOUND: { status: 404, message: "Location not found." },
    TASK_LOCATION_FORBIDDEN: { status: 403, message: "You don't have permission to do that." },
    TASK_LOCATION_IS_HQ: { status: 409, message: "This is its client's HQ. Make another of its locations the HQ first." },
    TASK_LOCATION_SHARED: { status: 400, message: "A shared location belongs to no client, so it can't be an HQ." },
    TASK_LOCATION_ARCHIVED: { status: 400, message: "This location is archived. Restore it first." },
    // Only one no task has used is deleted (LATER_CHANGES_PLAN.md §7.21): a task took it meanwhile.
    TASK_LOCATION_IN_USE: { status: 409, message: "A task uses this location now, so it can't be deleted. It can be archived instead." },
    // A task's location (§2.3).
    NESTED_TASK_NOT_FOUND: { status: 404, message: "The nested task is unavailable." },
    NESTED_TASK_APPROVALS_PENDING: { status: 409, message: "At least one task still needs approval." },
    NESTED_TASK_ORIGINAL_HAS_MEMBERS: { status: 409, message: "The original task has linked tasks." },
    NESTED_TASK_REQUEST_CONFLICT: { status: 400, message: "A linked task must be created from its original task." },
    NESTED_TASK_ORIGINAL_REQUIRED: { status: 409, message: "Open the original task to add work to this group." },
    NESTED_TASK_GROUP_FINISHED: { status: 409, message: "This nested task group has already finished." },
    TASK_LOCATION_REQUIRED: { status: 400, message: "Pick where the task is done." },
    TASK_LOCATION_NEEDS_PIN: { status: 400, message: "This location has no pin yet. Place its pin on the Locations page, then pick it." },
    TASK_LOCATION_OTHER_CLIENT: { status: 400, message: "That location is another client's. Pick one of this client's locations, or a shared one." },
    COMPANY_SELECTION_REQUIRED: { status: 400, message: "Choose a company first." },
    // Mark all as paid pays exactly what was confirmed (CLIENTS_PLAN.md §4.1).
    REIMBURSEMENT_METHOD_DISABLED: { status: 409, message: "This payment method is no longer available in company settings." },
    TASK_COST_PAYMENT_RECORDED: { status: 409, message: "A payment has already been recorded or queued for these costs. Open Employee Costs to review what remains." },
    PAYMENT_LIST_CHANGED: { status: 409, message: "The costs to pay changed since you looked. Look at the list again, then pay." },
    PAYMENT_CONFIRMATION_REQUIRED: { status: 400, message: "Confirm what's paid first." },
    // A payment is a person's share of a task, not one of its costs (CLIENTS_PLAN.md §5.9).
    PAYMENT_BY_COST_NAME: { status: 400, message: "Payments are made per task. Clear the cost name filter to pay." },
    // A task whose costs are paid stays, with its payment record (§4.2).
    TASK_HAS_PAID_COSTS: { status: 409, message: "This task's costs are paid, so it can't be deleted." },
    SETTLEMENT_NOT_FOUND: { status: 404, message: "Settlement not found." },
    ONLY_PAID_SUPPORTED: { status: 400, message: "A payment can only be marked as paid." },
    UNKNOWN_SUBSCRIPTION_TYPE: { status: 400, message: "This payment's subscription type isn't one the system knows." },
    ATTENDANCE_REQUIRES_HR: { status: 400, message: "The attendance add-ons need HR: attendance feeds payroll." },
    CLIENT_PORTAL_REQUIRES_COMPANY_MANAGEMENT: { status: 400, message: "The client portal needs Company Management: it shows clients what the company keeps for them." },
    // The attendance calendar (lib/services/attendance-calendar.service.ts).
    PAYROLL_MONTH_LOCKED: { status: 409, message: "That month's payroll is approved, so its attendance can't change." },
    INVALID_DATE: { status: 400, message: "That isn't a real date." },
    HOURS_NOT_WHOLE_MINUTES: { status: 400, message: "Times must be whole minutes." },
    START_OUT_OF_DAY: { status: 400, message: "A shift must start between 00:00 and 23:59." },
    END_NOT_AFTER_START: { status: 400, message: "A shift must end after it starts." },
    SHIFT_TOO_LONG: { status: 400, message: "A shift can be at most 24 hours." },
    BREAK_TOO_LONG: { status: 400, message: "The break must be shorter than the shift." },
    WORK_WEEK_EMPTY: { status: 400, message: "Choose at least one working day." },
    WORK_WEEK_INVALID_DAY: { status: 400, message: "That isn't a day of the week." },
    WORK_WEEK_DUPLICATE_DAY: { status: 400, message: "Each day can appear only once." },
    SCHEDULE_NAME_REQUIRED: { status: 400, message: "Give the schedule a name." },
    SCHEDULE_NAME_TAKEN: { status: 409, message: "This company already has a schedule with that name." },
    SCHEDULE_NOT_FOUND: { status: 404, message: "Schedule not found." },
    SCHEDULE_ARCHIVED: { status: 400, message: "That schedule has been archived." },
    SCHEDULE_DEFAULT_REQUIRED: { status: 400, message: "The company's first default schedule stays; make another one the default from a later date instead." },
    DEFAULT_NOT_FOUND: { status: 404, message: "That change of default schedule wasn't found." },
    SCHEDULE_IS_DEFAULT: { status: 400, message: "This schedule is the default now or from a later date, so it can't be archived. Make another one the default first." },
    SCHEDULE_IN_USE: { status: 409, message: "People are on this schedule now or from a later date. Move them first." },
    VERSION_DATE_TAKEN: { status: 409, message: "This schedule already changes on that date." },
    VERSION_NOT_FOUND: { status: 404, message: "That change of hours wasn't found." },
    LAST_VERSION: { status: 400, message: "A schedule needs hours; it can't lose its only set." },
    OVERRIDE_NAME_REQUIRED: { status: 400, message: "Give the seasonal hours a name." },
    OVERRIDE_ENDS_BEFORE_START: { status: 400, message: "The last day can't be before the first." },
    OVERRIDE_OVERLAPS: { status: 409, message: "Those dates overlap other seasonal hours on this schedule." },
    OVERRIDE_NOT_FOUND: { status: 404, message: "Seasonal hours not found." },
    NOBODY_TO_ASSIGN: { status: 400, message: "Choose at least one person." },
    USER_NOT_IN_COMPANY: { status: 400, message: "Everyone assigned must work for this company." },
    ASSIGNMENT_NOT_FOUND: { status: 404, message: "Assignment not found." },
    HOLIDAY_NAME_REQUIRED: { status: 400, message: "Give the holiday a name." },
    HOLIDAY_DATE_TAKEN: { status: 409, message: "There's already a holiday on that date." },
    HOLIDAY_NOT_FOUND: { status: 404, message: "Holiday not found." },
    // Public holidays apply (FIRST_CHANGES_PLAN.md §6, PR 362).
    PUBLIC_HOLIDAYS_CHANGE_TO_COME: { status: 409, message: "A change of public holidays is already to come. Withdraw it first." },
    PUBLIC_HOLIDAYS_CHANGED_LATER: { status: 409, message: "Public holidays last changed on that date or after it. Choose a later date." },
    PUBLIC_HOLIDAYS_ALREADY_OFF: { status: 409, message: "Public holidays are already off then." },
    PUBLIC_HOLIDAYS_ALREADY_ON: { status: 409, message: "Public holidays already apply then." },
    PUBLIC_HOLIDAYS_CHANGE_NOT_FOUND: { status: 404, message: "That change of public holidays wasn't found." },
    PUBLIC_HOLIDAYS_CHANGE_BEGUN: { status: 409, message: "That change has begun, so it stays. Turn public holidays back from a later date instead." },
    // The attendance policy (lib/services/attendance-policy.service.ts).
    POLICY_INVALID: { status: 400, message: "That policy is missing a setting or has one out of range." },
    BANDS_EMPTY: { status: 400, message: "Add at least one band, or charge per minute instead." },
    BANDS_NOT_CONTIGUOUS: { status: 400, message: "Bands must start right after the grace period and follow on without gaps or overlaps." },
    BANDS_OPEN_BEFORE_END: { status: 400, message: "Only the last band can be open-ended." },
    BANDS_NOT_OPEN_ENDED: { status: 400, message: "The last band must be open-ended, so every minute late is covered." },
    PERMISSION_LIMITS_REVERSED: { status: 400, message: "The shortest permission can't be longer than the longest." },
    MISSION_ALLOWANCE_AMOUNT_MISSING: { status: 400, message: "Say what one day of the mission allowance is worth." },
    PERMISSION_REQUEST_OVER_ALLOWANCE: { status: 400, message: "One permission can't be longer than the whole month's allowance." },
    TEMPLATE_NOT_FOUND: { status: 404, message: "Template not found." },
    TEMPLATE_NAME_REQUIRED: { status: 400, message: "Give the template a name." },
    TEMPLATE_NAME_TAKEN: { status: 409, message: "There's already a template with that name." },
    // Punches (lib/services/attendance-punch.service.ts).
    INVALID_MONTH: { status: 400, message: "That isn't a month." },
    INVALID_CURSOR: { status: 400, message: "That page marker isn't valid. Start from the first page." },
    REASON_REQUIRED: { status: 400, message: "Say why." },
    CANNOT_CORRECT_OWN: { status: 403, message: "Nobody can correct their own attendance." },
    USER_NOT_FOUND: { status: 404, message: "That person wasn't found in this company." },
    PUNCH_NOT_FOUND: { status: 404, message: "Punch not found." },
    PUNCH_ALREADY_VOIDED: { status: 409, message: "That punch has already been withdrawn." },
    IMPORT_TOO_MANY_ROWS: { status: 400, message: "A file can hold at most 20,000 punches. Split it by month." },
    IMPORT_NOTHING_NEW: { status: 409, message: "Every punch in this file is already in, or in a month whose payroll is approved." },
    IMPORT_NOT_FOUND: { status: 404, message: "Import not found." },
    IMPORT_ALREADY_VOIDED: { status: 409, message: "That import has already been withdrawn." },
    CODE_REQUIRED: { status: 400, message: "Enter the employee number." },
    CODE_TAKEN: { status: 409, message: "That employee number already belongs to someone. Remove it first." },
    CODE_NOT_FOUND: { status: 404, message: "That employee number isn't mapped." },
    // Requests (lib/services/attendance-request.service.ts).
    INVALID_TIME: { status: 400, message: "That isn't a time of day." },
    PERMISSION_HOURS_OFF: { status: 400, message: "The attendance policy doesn't allow permission hours on that day." },
    PERMISSION_TYPE_NOT_ALLOWED: { status: 400, message: "The attendance policy doesn't allow that kind of permission." },
    PERMISSION_TOO_SHORT: { status: 400, message: "That's shorter than the shortest permission the policy allows." },
    PERMISSION_TOO_LONG: { status: 400, message: "That's longer than the longest permission the policy allows." },
    PERMISSION_TOO_MANY_REQUESTS: { status: 409, message: "You've used every permission request the policy allows this month." },
    PERMISSION_OVER_ALLOWANCE: { status: 409, message: "That's more than what's left of this month's permission hours." },
    PERMISSION_TOO_LATE: { status: 400, message: "It's too late to ask for that permission: the policy allows asking only in advance, or within a set time after." },
    PERMISSION_OVERLAPS: { status: 409, message: "You already have a permission at that time." },
    REQUEST_NOT_FOUND: { status: 404, message: "Request not found." },
    REQUEST_ALREADY_DECIDED: { status: 409, message: "That request has already been decided or withdrawn." },
    // Rejecting a salary advance (LATER_CHANGES_PLAN.md §7.5, step 3b, PR 452).
    SALARY_ADVANCE_REASON_TOO_LONG: { status: 400, message: "A reason can be at most 300 characters." },
    // Managing one on the person's profile (§7.5, step 5a, PR 454).
    SALARY_ADVANCE_NOT_FOUND: { status: 404, message: "Salary advance not found." },
    SALARY_ADVANCE_CHANGED: { status: 409, message: "This salary advance changed meanwhile." },
    SALARY_ADVANCE_SETTLE_INVALID: { status: 400, message: "Say how it's paid back: received in cash, by bank transfer, or taken by the next payroll." },
    SALARY_ADVANCE_MOVE_INVALID: { status: 400, message: "Say which payroll month the next installment is moved to." },
    // A cost with no task (LATER_CHANGES_PLAN.md §7.25, step 25a): Add cost and Review say each in the page's language.
    EXPENSE_AMOUNT_NOT_NUMBER: { status: 400, message: "A number, as 12.50." },
    EXPENSE_AMOUNT_NOT_POSITIVE: { status: 400, message: "More than 0, as it's money spent." },
    EXPENSE_AMOUNT_PIASTRE: { status: 400, message: "Two decimals at most, to the piastre: 12.50, not 12.505." },
    EXPENSE_AMOUNT_TOO_LARGE: { status: 400, message: "That's more than an expense can be." },
    EXPENSE_DATE_INVALID: { status: 400, message: "Today or before, as it's been spent already." },
    EXPENSE_PURPOSE_INVALID: { status: 400, message: "Give it a cost name, in up to 200 characters." },
    EXPENSE_DETAILS_INVALID: { status: 400, message: "Details are up to 200 characters." },
    EXPENSE_RECEIPT_NEEDED: { status: 400, message: "A receipt is needed for this amount. Add a photo or a PDF of it." },
    EXPENSE_PERSON_NOT_FOUND: { status: 404, message: "That person isn't one of the company's." },
    EXPENSE_NOT_FOUND: { status: 404, message: "Expense not found." },
    EXPENSE_ALREADY_DECIDED: { status: 409, message: "This expense was decided meanwhile." },
    EXPENSE_CHANGED: { status: 409, message: "This expense was changed meanwhile. It's shown as it is now." },
    EXPENSE_REASON_NEEDED: { status: 400, message: "Say why it's rejected, in up to 300 characters." },
    // Paying one back (LATER_CHANGES_PLAN.md §7.25, 25b-1).
    EXPENSE_ALREADY_PAID: { status: 409, message: "This expense was paid back meanwhile." },
    EXPENSE_NOT_APPROVED: { status: 409, message: "Only an approved expense is paid back." },
    EXPENSE_PAY_WAY_INVALID: { status: 400, message: "Say how it's paid back: from custody, in cash or on the next payslip." },
    // On the next payslip (§7.25, 25b-2).
    EXPENSE_PAYSLIP_UNAVAILABLE: { status: 409, message: "It can't be added to a payslip now: the company has no payroll, or they no longer work here." },
    EXPENSE_PAYSLIP_CHANGED: { status: 409, message: "An expense on this payroll changed meanwhile. Please approve it again." },
    EXPENSE_CUSTODY_INVALID: { status: 400, message: "What custody pays is more than 0, no more than the expense, to the piastre." },
    EXPENSE_CUSTODY_NOT_HELD: { status: 409, message: "That's more than they hold in custody now." },
    EXPENSE_CUSTODY_OFF: { status: 409, message: "The company doesn't use custody, so it's paid back in cash." },
    REQUEST_ALREADY_STARTED: { status: 409, message: "That permission has already begun, so it can't be withdrawn." },
    CANNOT_DECIDE_OWN: { status: 403, message: "Nobody can decide their own attendance request." },
    PUNCH_IN_FUTURE: { status: 400, message: "A missing punch must be a time that has passed." },
    MISSING_PUNCH_ALREADY_REPORTED: { status: 409, message: "You've already reported a punch at that time." },
    // Missions (ATTENDANCE_PLAN.md §6.10, PR 283).
    MISSIONS_OFF: { status: 400, message: "The attendance policy doesn't allow missions on one of those days." },
    MISSION_DATES_INVALID: { status: 400, message: "A mission by days needs its first and last dates, in order; one by hours, its date and the part of the day." },
    MISSION_TOO_LONG: { status: 400, message: "A mission by days can't be longer than 90 days." },
    MISSION_OUT_OF_RANGE: { status: 400, message: "Missions can't be asked for on those dates. Pick days the calendar offers." },
    MISSION_OVERLAPS: { status: 409, message: "There's already a mission on one of those days." },
    MISSION_OVERLAPS_DAY_OFF: { status: 409, message: "There's already a day off on one of those days." },
    MISSION_NOT_APPROVED: { status: 409, message: "Only an approved mission can be cancelled, and that one isn't approved now." },
    MISSION_TASK_NOT_OPEN: { status: 400, message: "That task isn't one of your open tasks." },
    DAY_OFF_OVERLAPS_MISSION: { status: 409, message: "There's already a mission on one of those days." },
    OVERTIME_OFF: { status: 400, message: "The attendance policy doesn't count overtime on that day." },
    OVERTIME_NEEDS_NO_APPROVAL: { status: 400, message: "The attendance policy pays overtime on that day without approval." },
    OVERTIME_MINUTES_REQUIRED: { status: 400, message: "Say how many minutes of overtime are approved." },
    DECISION_NOT_FOUND: { status: 404, message: "Decision not found." },
    ATTENDANCE_PAYROLL_MONTH_PAID: { status: 409, message: "That month's payroll is already approved. Choose a month after the last approved payroll." },
    DISCREPANCY_NOT_FOUND: { status: 404, message: "Not found." },
    DISCREPANCY_ALREADY_RESOLVED: { status: 409, message: "That has already been marked resolved." },
    NOTHING_TO_DECIDE: { status: 409, message: "That day has nothing of that kind to decide: it isn't late, early or absent as measured." },
    AGENT_NAME_REQUIRED: { status: 400, message: "Give the agent a name, such as the office it is in." },
    AGENT_NOT_FOUND: { status: 404, message: "Agent not found." },
    AGENT_REVOKED: { status: 409, message: "That agent has been revoked. Add a new one instead." },
    DEVICE_NAME_REQUIRED: { status: 400, message: "Give the terminal a name, such as where it is mounted." },
    DEVICE_NOT_FOUND: { status: 404, message: "Terminal not found." },
    DEVICE_RETIRED: { status: 409, message: "That terminal is already retired." },
    DEVICE_NOT_RETIRED: { status: 409, message: "That terminal is in use; there is nothing to restore." },
    DEVICE_IN_USE_ELSEWHERE: { status: 409, message: "Another company is using that terminal now. It must be retired there before it can come back here." },
    // Terminal brands, the Super Admin's list (ATTENDANCE_PLAN.md §17.9, PR 279).
    BRAND_NOT_FOUND: { status: 404, message: "That brand isn't there any more. Refresh the page to see the list as it is now." },
    BRAND_NAME_REQUIRED: { status: 400, message: "Give the brand a name, as printed on the terminal." },
    BRAND_NAME_TAKEN: { status: 409, message: "There's already a brand with that name." },
    BRAND_PROTOCOL_UNKNOWN: { status: 400, message: "Nizmo speaks ZKTeco's protocol and Hikvision's ISAPI. A brand whose terminals speak another can't be added yet." },
    BRAND_PROTOCOL_IN_USE: { status: 409, message: "Terminals have this brand, so its protocol can't change: they would stop being heard." },
    BRAND_IN_USE: { status: 409, message: "Terminals have this brand, so it can't be deleted. Retire it instead." },
    BRAND_RETIRED: { status: 409, message: "That brand is already retired." },
    BRAND_NOT_RETIRED: { status: 409, message: "That brand is offered already; there's nothing to put back." },
    // A terminal's brand, picked by an Admin (§17.9, PR 280).
    DEVICE_BRAND_PROTOCOL: { status: 409, message: "That brand's terminals speak another protocol than this one, so this terminal can't have it. Pick one that speaks its protocol." },
    DEVICE_BRAND_RETIRED: { status: 409, message: "That brand has been retired, so it isn't offered for terminals any more. Pick another, or ask a Super Admin to put it back." },
    // A terminal added by hand, and its address (§17.7, PR 292).
    DEVICE_SERIAL_REQUIRED: { status: 400, message: "Give the terminal's serial number, as printed on it." },
    DEVICE_SERIAL_TAKEN: { status: 409, message: "This company already has a terminal with that serial number. If it was retired, restore it instead." },
    DEVICE_DIRECT_NOT_ALLOWED: { status: 409, message: "Terminals that send their scans straight to Nizmo aren't turned on for this company. A Super Admin turns them on." },
    DEVICE_CONNECTION_NOT_BUILT: { status: 409, message: "Nizmo can't connect this brand's terminals that way yet." },
    DEVICE_NO_ADDRESS: { status: 409, message: "Only a terminal that sends its scans straight to Nizmo has an address to issue." },
    // A ZKTeco terminal straight to Nizmo, let in from its office's internet address (§17.3, PR 297).
    DEVICE_OFFICE_ADDRESS_REQUIRED: { status: 400, message: "Give the office's internet address: the terminal is let in from there alone." },
    DEVICE_INVALID_OFFICE_ADDRESS: { status: 400, message: "Each office address must be an address, such as 203.0.113.7, or a range, such as 203.0.113.0/28." },
    DEVICE_TOO_MANY_OFFICE_ADDRESSES: { status: 400, message: "A terminal can be let in from 20 office addresses at most." },
    DEVICE_SAME_CONNECTION: { status: 409, message: "The terminal already connects that way." },
    DEVICE_NO_OFFICE_ADDRESS: { status: 409, message: "Only a ZKTeco terminal that sends its scans straight to Nizmo is let in from its office's address." },
    PHONE_KEY_INVALID: { status: 400, message: "The phone's key isn't one we can use. Update the app and try again." },
    PHONE_SIGNATURE_INVALID: { status: 400, message: "The phone's signature didn't check out. Try again." },
    PHONE_CHALLENGE_INVALID: { status: 400, message: "That request has expired or was already used. Try again." },
    PHONE_ATTESTATION_FAILED: { status: 403, message: "This phone or app couldn't be verified as genuine." },
    PHONE_KEY_IN_USE: { status: 409, message: "This phone is already registered. Reinstall the app to register it again." },
    PHONE_NOTHING_PENDING: { status: 409, message: "There's no new phone waiting for approval." },
    PHONE_NOT_FOUND: { status: 404, message: "Phone not found." },
    PHONE_NOT_PENDING: { status: 409, message: "That phone has already been decided, or the request was withdrawn." },
    PHONE_NOT_ACTIVE: { status: 409, message: "That phone isn't in use, so there is nothing to revoke." },
    FACE_PROTECTED_ONLY: { status: 403, message: "Only the protected Super Admin can switch face verification on or off." },
    FACE_STATE_MOVE: { status: 409, message: "Face verification can't go straight to that state. Turning it off for good is \"pause and purge\"." },
    FACE_PROTOTYPE_NOT_ALLOWED: { status: 409, message: "This is the test version of the face check, which this server doesn't accept. Use an app with the real face check." },
    FACE_NOT_ALLOWED: { status: 409, message: "Face verification can be offered only once it is on for the system, the company holds the Mobile App add-on, and the company has confirmed its legal readiness." },
    FACE_NOT_AVAILABLE: { status: 409, message: "Face verification isn't available in this company now." },
    FACE_NOT_REQUIRED: { status: 409, message: "Face verification isn't asked of you, so there is nothing to consent to." },
    FACE_CONSENT_OUTDATED: { status: 409, message: "The consent text has changed. Read the new text and accept it." },
    FACE_CONSENT_REQUIRED: { status: 409, message: "Accept the face verification consent first." },
    FACE_PHOTO_INVALID: { status: 400, message: "The photo couldn't be used. Take it again." },
    FACE_PHONE_NOT_ACTIVE: { status: 409, message: "Face verification is set up on your approved phone only." },
    FACE_REVIEW_NOT_FOUND: { status: 404, message: "Face verification photo not found." },
    FACE_REVIEW_CLOSED: { status: 409, message: "That face verification photo has already been decided." },
    FACE_PHOTO_NONE: { status: 404, message: "There's no photo to show." },
    FACE_KEY_NOT_ROTATING: { status: 409, message: "Set the old key as FACE_PHOTO_KEY_PREVIOUS and redeploy first: there is nothing to re-encrypt from." },
    FACE_KEY_SAME: { status: 409, message: "FACE_PHOTO_KEY_PREVIOUS is the same as FACE_PHOTO_KEY: the key hasn't been changed. Set FACE_PHOTO_KEY to the new key and redeploy." },
    FACE_PHOTO_UNREADABLE: { status: 409, message: "This photo was stored with an encryption key the server no longer has, so it can't be shown." },
    FACE_NOT_ENROLLED: { status: 409, message: "This person hasn't set up face verification yet, so there is nothing to re-verify." },
    CHECK_IN_NOT_FOUND: { status: 404, message: "Check-in not found." },
    CHECK_IN_NOT_FLAGGED: { status: 409, message: "That check-in has already been decided." },
    LOCATION_NAME_REQUIRED: { status: 400, message: "Give the place a name, such as the office or the site." },
    LOCATION_INVALID_POINT: { status: 400, message: "That isn't a place on the map. Latitude is between -90 and 90, longitude between -180 and 180." },
    LOCATION_INVALID_RADIUS: { status: 400, message: "The radius must be a whole number of metres, from 20 to 5000." },
    LOCATION_INVALID_IP: { status: 400, message: "Each office IP must be an address, such as 203.0.113.7, or a range, such as 203.0.113.0/28." },
    LOCATION_TOO_MANY_IPS: { status: 400, message: "A place can have at most 20 office IPs." },
    LOCATION_NOT_FOUND: { status: 404, message: "Place not found." },
    LOCATION_ARCHIVED: { status: 409, message: "That place is archived. Restore it first." },
    LOCATION_NOT_ARCHIVED: { status: 409, message: "That place is in use; there is nothing to restore." },
    LOCATION_PEOPLE_NOT_IN_COMPANY: { status: 400, message: "Everyone you choose must work for this company." },
    ENROLMENT_CODE_INVALID: { status: 400, message: "That code isn't valid. It may have expired or already been used; ask for a new one." },
    SOME_TASKS_NOT_FOUND_OR_ACCESS_DENIED: { status: 403, message: "Some of these tasks don't exist, or aren't yours to pay." },
    // The client messages on WhatsApp (CLIENT_PORTAL_PLAN.md §7.1, PR 347).
    MESSAGE_EMPTY: { status: 400, message: "The message can't be empty." },
    MESSAGE_TOO_LONG: { status: 400, message: "A message can be at most 1,000 characters." },
    MESSAGE_FIELD: { status: 400, message: "The message names a field it can't fill. Take it out and save again." },
    MESSAGE_CHANGED_SINCE: { status: 409, message: "Someone else changed this message since this page opened. It's shown as it is now; your changes are kept to save again." },
    // A company's own copy of them, where its package has the client portal (§7.1, PR 348).
    CLIENT_PORTAL_NOT_IN_PACKAGE: { status: 403, message: "This company's package doesn't include the client portal." },
    // Owners are given no work (LATER_CHANGES_PLAN.md §7.3, step 3b2, PR 428).
    ASSIGNEE_IS_OWNER: { status: 409, message: "Owners aren't given work. Pick someone who isn't an owner." },
}

/**
 * A refusal the person reads, in their page's language (LATER_CHANGES_PLAN.md
 * §7.29): the Arabic of lib/api-errors-ar.ts on an Arabic page, the English
 * otherwise. Its status and code are the same in both.
 */
export function refusalIn(code: string, locale: Locale = "en") {
    const refusal = KNOWN_REFUSALS[code]
    return { status: refusal.status, message: locale === "ar" && Object.hasOwn(REFUSALS_AR, code) ? REFUSALS_AR[code] : refusal.message }
}

export function knownRefusal(error: unknown, locale: Locale = "en") {
    const code = error instanceof Error ? error.message : undefined
    return code && Object.hasOwn(KNOWN_REFUSALS, code) ? refusalIn(code, locale) : undefined
}

/**
 * A sentence a route wrote itself, in the page's language (LATER_CHANGES_PLAN.md
 * §7.29, step 2): its Arabic on an Arabic page where there is one, else as it came.
 */
export { sentenceArabic as sentenceIn } from "@/lib/api-sentences-ar"
