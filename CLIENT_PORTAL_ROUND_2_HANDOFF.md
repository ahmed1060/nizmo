# Client portal, round 2: where it stands

A handoff for whoever builds `CLIENT_PORTAL_ROUND_2_PLAN.md` (Codex or
another agent). Read the plan first; this file says what happened, what is
settled, what is still open, and how to start.

Written 2026-12-19, against `main` at `618179d` (after #566).

## Where it stands

- **The plan is settled.** All 14 decisions in the plan's §8 were made by
  the product owner on calls on 2026-12-18 and 2026-12-19.
- **Steps 1–4 are implemented on stacked branches.** The statements,
  notifications, documents and staff-preview PRs are listed in merge
  order in plan §7.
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
  number onto the client live. Plan §6 requires the number at employee
  account creation, prompts existing employees without a number at
  sign-in, and relabels it.

## Mobile number decisions confirmed

- The same mobile and WhatsApp number is required for every employee at
  account creation.
- The portal reads the responsible accountant's current number from their
  profile. The client's own mobile field stays separate.

## How to work (the owner's rules)

- Stack one PR at a time in the plan's §7 order and record the PR links
  there. Self-review each PR carefully before opening it, then wait for
  the owner's review before starting the next one.
- The owner handles merging. Report each PR's checks and merge status.
- A production database migration needs the owner's own yes, separately.
- When a review finds a problem, show the owner the problem and the fix in
  plain words.
- Screen text in the formal wording the system uses, from
  `lib/translations/ar.ts`; never colloquial Egyptian. Follow `DESIGN.md`.
- Keep `CLIENT_PORTAL_ROUND_2_PLAN.md` up to date with each PR, in its
  change log, and move the built items out of `CLIENT_PORTAL_PLAN.md` §13.

## Next step

Review plan §7 step 6 (employee mobile number,
[PR #573](https://github.com/ahmed1060/nizmo/pull/573)), stacked above client
two-factor ([PR #572](https://github.com/ahmed1060/nizmo/pull/572)). This is
the last feature in the Round 2 stack. Merge #568, #569, #570, #571,
#572, then #573. Employee creation, the mandatory
sign-in step and profile changes all use `User.whatsappNumber`. Existing
employees fill a missing number at their next sign-in. The accountant's
current number is read directly from their profile and the client's own
mobile field is separate.

Local verification passed lint, typecheck, 462 focused tests and 104
scratch PostgreSQL tests. This feature uses the existing schema.

The dashboard checks the server session for mobile setup. A number entered
by a profile editor takes effect when the employee's session rechecks it.
