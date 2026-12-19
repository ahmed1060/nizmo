# Client portal, round 2: where it stands

A handoff for whoever builds `CLIENT_PORTAL_ROUND_2_PLAN.md` (Codex or
another agent). Read the plan first; this file says what happened, what is
settled, what is still open, and how to start.

Written 2026-12-19, against `main` at `618179d` (after #566).

## Where it stands

- **The plan is settled.** All 14 decisions in the plan's §8 were made by
  the product owner on calls on 2026-12-18 and 2026-12-19.
- **Nothing is built.** No code, no migration, no branch other than the one
  that adds these two files. The owner asked that no build PR be opened
  until they say so.
- The mockups were reviewed with the owner on a private page that used
  Nizmo's own `components/ui/ui.css`, tokens and translation strings. That
  page can't be opened from here; the plan describes every screen in
  words, with its exact Arabic text, block by block.

## How it got here

1. The owner asked what the client portal shows a client today: one page,
   the tax position (claims, totals, aging, contact the accountant on
   WhatsApp, download the statement, change password).
2. They asked whether tax returns, payments and documents exist on the
   staff side. Returns: no. Payments: only a claim's paid total. Documents:
   yes, as client record sections. Returns and payments were left out of
   this round.
3. They chose this round: documents, statements shown after approval,
   client notifications, two-factor for clients, and a staff preview of
   the portal.
4. Statement approval: today there is only `إصدار كشف الحساب`, which locks
   the copy; the owner decided approval is a separate step that shows it
   to the client, that staff see every issued statement, and that a client
   can see several statements.
5. The mockups were rebuilt on Nizmo's real theme and wording at the
   owner's request.
6. The owner answered the 10 open questions, added deleting a statement
   (3 more decisions), and settled the urgent email list.
7. On 2026-12-19 they added a mobile number for every employee (§6 of the
   plan), and decided it is the same number as the WhatsApp number.

## What the plan builds on (checked in the code)

- `IssuedClientStatement` and `issueClientStatement`
  (`lib/services/client-statement.service.ts`): issuing locks expenses by
  setting `ClientExpense.issuedAt` to the copy's `issuedAt`. There is no
  foreign key from an expense to its copy, hence the new
  `issuedStatementId` (plan §2).
- "With receipts" (`?receipts=0`) and the view (`?by=name`) on
  `app/(dashboard)/dashboard/clients/[id]/statement/page.tsx` are display
  choices only; the copy always stores every receipt URL. The plan saves
  both at issue.
- Receipt files are held while a copy names them
  (`lib/services/cost-receipts.ts`, `maintenance.service.ts`), so deleting
  a copy frees them for the existing cleanup.
- Each new statement's opening balance carries older uncollected expenses,
  which is why only the latest statement can be deleted.
- The tax position update email exists
  (`lib/services/tax-update-email.service.ts`). A sign-in-from-a-new-device
  email does **not** exist anywhere in Nizmo, not even for staff: it is new
  work in plan §4.
- Staff two-factor (`components/security/MfaSection.tsx`, `CodeBoxes`,
  `TrustedDevice`, step-up in `lib/step-up.ts`) is reused for clients.
- The role preview (ROLES_PLAN.md §6.6, `PreviewNote`) is the model for
  the client preview.
- `User.whatsappNumber` (optional), the profile card `WhatsAppCard`, and
  the responsible accountant (`ClientAccountant`,
  `components/tax/ResponsibleAccountant.tsx`,
  `components/portal/ContactWhatsApp.tsx`) already pull the accountant's
  number onto the client live. Plan §6 makes the number required at
  sign-in and relabels it.

## Still open

Two small questions in plan §6.2, each with a proposed answer:

- Is the mobile number required from every employee, or only accountants
  responsible for a client? Proposed: every employee.
- Is the accountant's number shown on the client live (as today), or
  copied into the client's own mobile field? Proposed: shown live.

Ask the owner before building §6 if these aren't answered by then.

## How to work (the owner's rules)

- One PR at a time, in the plan's §7 order. Self-review each PR carefully
  before opening it.
- Never merge without the owner's word. Report each PR as clean, ready
  and conflict-free, then wait.
- A production database migration needs the owner's own yes, separately.
- When a review finds a problem, show the owner the problem and the fix in
  plain words.
- Screen text in the formal wording the system uses, from
  `lib/translations/ar.ts`; never colloquial Egyptian. Follow `DESIGN.md`.
- Keep `CLIENT_PORTAL_ROUND_2_PLAN.md` up to date with each PR, in its
  change log, and move the built items out of `CLIENT_PORTAL_PLAN.md` §13.

## First step

Start with plan §7 step 1 (portal tabs and statements). Before writing it,
confirm the state of `main` still matches §0 of the plan, since it was
checked against `618179d`.
