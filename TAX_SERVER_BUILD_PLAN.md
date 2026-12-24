# The tax server: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The office's own program sends every client's tax claims, official
letters, alerts and bell notifications to Nizmo after each run, in place of
uploading files by hand.

**Architecture:** The program enrols once with a code and then calls out to
`/api/tax-server/*` with a token of its own, as the fingerprint program does
on `/api/agent/*`. It sends one request for each client, holding whole
lists; Nizmo works out what changed. Claims go through the rules and the
save an upload uses today. The other three are one table, `TaxNotice`.

**Tech stack:** Next.js, Prisma and Postgres, SWR, vitest; Python 3.12 and
unittest in the program's repository.

**Spec:** `TAX_SERVER_PLAN.md`, and the 16 approved mockups (canvas "Tax
server mockups", approved 2026-12-24).

## Global constraints

- Five pull requests, in order. Each is merged only on the owner's word.
- Migrations only add. New tables turn row level security on, in the same
  migration.
- `TaxClaimsSource` starts as `BOOKMARK`, so nothing changes for a company
  until it chooses Office server.
- The three "what reaches clients" settings start as Automatic.
- A code works once, for 30 minutes. One server at a time for a company.
- Not heard from: after 3 days.
- The last day to pay is always **آخر موعد للسداد قبل الغرامة**. The words
  "تاريخ انتهاء المطالبة" are never shown.
- Buttons: Show to client / Hide from client (إظهار للعميل / إخفاء عن العميل).
- Tax passwords and PDFs are never sent. An unknown field is ignored, never
  stored.
- Logical CSS and tokens only; Arabic digits in Arabic; no " · ".
- Every pull request adds its lines to `lib/whats-new.ts` and
  `lib/whats-new-admin.ts`, its section to `LATER_CHANGES_PLAN.md`, and its
  audit log actions in both languages.
- Test data is made up. No real client, tax number or letter in either
  repository.

## Review focus

1. **The portal answers with an empty page.** The program must not send it
   as "no claims", which would clear a client's claims. Task 13.
2. **Every bell notification gets the same number.** They must not become
   one. The program falls back to a number made from the text (Task 13);
   Nizmo refuses a list where one number has two texts (Task 6).
3. **The same run is sent twice**, after a lost reply. Nothing is announced
   or emailed twice. Tasks 6 and 9.
4. **A client is matched months later.** Its first letters are old: staff
   only, no notifications, no email. Tasks 6 and 9.
5. **A line is hidden after its title went to the client's bell.** That
   notification goes too. Task 11.

---

## What the program sends (all tasks use this)

`POST /api/tax-server/enrol`, no token: `{ code, hostname, version }`.
Answers 201 `{ data: { token, name, company } }`.

`POST /api/tax-server/clients`, one for each client:

```json
{
  "runId": "2026-12-24T07:00:03",
  "taxNumber": "100200301",
  "name": "شركة الدلتا للتوريدات",
  "readOn": "2026-12-24",
  "sections": {
    "claims":  { "ok": true, "items": [{ "claimNumber": "0012", "item": "…", "taxType": "…", "registrationType": null, "originalAmount": 100, "paidAmount": 0, "remainingAmount": 100, "currency": "…", "status": "في انتظار السداد", "periodStart": "2026-01-01", "periodEnd": "2026-12-31", "dueDate": "2027-01-31" }] },
    "letters": { "ok": true, "items": [{ "number": "4471023", "title": "…", "date": "2026-12-23", "fileReady": true }] },
    "alerts":  { "ok": true, "items": [{ "number": "…", "type": "…", "importance": "هام", "text": "…", "date": null }] },
    "bell":    { "ok": false, "error": "…" }
  }
}
```

A section left out wasn't asked for and is left alone. Answers 200
`{ data: { matched, sections: { claims: "saved" | "refused" | "kept", … } } }`.

`POST /api/tax-server/runs`, at the end: `{ runId, companies, failed: [{ taxNumber, name, error }] }`.

Errors carry a stable `code`, as `/api/agent/*` does.

---

## PR 1: the connection and the tax number

### Task 1: a client's tax number

**Files:** create `lib/tax-number.ts`, `lib/tax-number.test.ts`; modify
`prisma/schema.prisma`, `lib/validations/client.schema.ts`,
`lib/services/client.service.ts`, `app/api/clients/route.ts`, the client's
form and page, `lib/api-errors.ts`, `lib/translations/{en,ar}.ts`.

**Produces:** `taxNumberKey(typed: string): string | null`, the digits
without zeros at the start, null where it can't be one; `Client.taxNumber`
(as typed, Latin digits) and `Client.taxNumberKey`, unique in the company.

- [ ] Test: `taxNumberKey("001-002-030") === "1002030"`; Arabic digits
  `"١٠٠٢٠٠٣٠١"` give `"100200301"`; `""`, `"000"`, `"12a"` and 21 digits give null.
- [ ] Migration `client_tax_number`: both columns nullable,
  `@@unique([companyId, taxNumberKey])`.
- [ ] Optional field "Tax number" (رقم التسجيل الضريبي) in the form, shown on the
  client's page. Two clients with one number: `CLIENT_TAX_NUMBER_TAKEN`,
  naming the other client.
- [ ] Database test: `0100` and `100` clash in one company, not across two;
  clearing it saves null in both columns.
- [ ] Run the checks, commit.

### Task 2: the server, its code and its token

**Files:** create `lib/services/tax-server.service.ts`,
`lib/tax-server/{credentials,health,access,handler}.ts` and their tests,
`lib/tax-server.db.test.ts`, `lib/program-api.ts`,
`app/api/tax-server/enrol/route.ts`,
`app/api/company-messages/server/{route.ts,[id]/route.ts,[id]/code/route.ts}`;
modify `lib/attendance/agent-handler.ts`, `lib/attendance/agent-credentials.ts`,
`lib/permissions/{catalogue,built-in}.ts`, `lib/company-settings-tabs.ts`,
`lib/features/routes.ts`, `lib/services/company.service.ts`.

**Produces:**
- `model TaxServer { id, companyId, name, status, codeHash?, codeExpiresAt?, tokenHash?, hostname?, version?, enrolledAt?, lastHeardAt?, lastRunId?, lastRunAt?, lastRunFailed (Int), alertedAt?, createdById, createdAt, updatedAt, revokedAt?, revokedById? }`,
  with a unique index on `companyId` where `"revokedAt" IS NULL`.
- `Company.taxServerSetupByCompany Boolean @default(false)`.
- `TaxServerService.{current, create, reissueCode, revoke, enrol, authenticate}`,
  shaped as `AttendanceAgentService`'s; `AuthenticatedTaxServer = { id, companyId, timeZone }`.
- `withTaxServerHandler(handler: (req, server, body) => Promise<NextResponse>)`.
- `taxServerHealth(server, now): "WAITING" | "CONNECTED" | "PROBLEMS" | "SILENT"`,
  `SILENT_AFTER_DAYS = 3`.
- `mayTaxServer(actor, company): boolean`.
- Permission `tax.manage_server`, code 127, module `TAX_POSITION`, scope
  company, implies `tax.view`, high risk.

- [ ] Move the body reader, the maintenance answer and the failure answer
  from `agent-handler.ts` to `lib/program-api.ts`, with no change to what
  `/api/agent/*` answers: its tests pass untouched.
- [ ] `newAgentToken` and `bearerToken` take a prefix, `mka_` unless said.
  The tax server's is `mkt_`. Test: an `mka_` token is refused on
  `/api/tax-server/*`, and the other way round.
- [ ] Tests for health: no enrolment, `WAITING`; heard 71 hours ago,
  `CONNECTED`; 73 hours, `SILENT`; heard today with `lastRunFailed: 2`,
  `PROBLEMS`.
- [ ] Database tests: a second server is refused (`TAX_SERVER_EXISTS`), also
  when two are added at once; a code works once and not after 30 minutes; a
  code used on another PC stops the first PC's token; revoking stops it at
  once and lets another be added; a banned company, or a package without
  the client portal, is refused.
- [ ] Migrations: one for the table and column, a second granting the
  permission to each company's built-in Admin role only (`"builtIn" =
  'ADMIN'`, as `20270322000000_cash_account_permissions`). `CATALOGUE_VERSION`
  goes to 37, with the tests that pin it.
- [ ] Access tests: the Super Admin always; a holder only with the switch
  on; a holder with it off gets 404; Add and New code ask for the
  authenticator code (`assertStepUp(session, "tax.manage_server")`).
- [ ] The Client portal tab opens for either permission: `permission`
  becomes `permissions: readonly Permission[]`. Its message and email cards
  still show only to `client_messages.manage`.
- [ ] Run the checks, commit.

### Task 3: the server's card (mockups 1, 2, 3)

**Files:** create `components/tax-server/{TaxServerCard,TaxServerSetupCard,TaxServerGuidePage}.tsx`,
`app/(dashboard)/dashboard/settings/tax-server-guide/page.tsx`,
`lib/tax-server-screens.test.ts`; modify `components/CompanySettingsTabs.tsx`,
the translations.

- [ ] Draw the setup steps page and the list behind "See the problems",
  which the canvas doesn't have, and get the owner's approval first.
- [ ] Super Admin's switch, as `TerminalsSetupCard`: turning it on asks
  first, turning it off doesn't.
- [ ] Empty state, name dialog, code dialog, the four states, and the menu:
  New code, Move to another PC, Revoke, which asks first. The tiles come
  with Task 7.
- [ ] Browser check in Arabic, English and at 390px. Commit, open PR 1.

---

## PR 2: claims from the server

### Task 4: Bookmark or Office server

**Files:** create `components/tax-server/TaxSourceCard.tsx`,
`app/api/company-messages/tax-source/route.ts`; modify the schema,
`lib/services/{client-message-template,tax-claim}.service.ts`,
`components/tax/TaxPosition.tsx`, the tax export page.

**Produces:** `enum TaxClaimsSource { BOOKMARK OFFICE_SERVER }`,
`Company.taxClaimsSource @default(BOOKMARK)`,
`taxClaimsSource(companyId): Promise<TaxClaimsSource>`.

- [ ] Database tests: with Office server on, `taxClaimsNow` and
  `saveTaxFile` are refused with `TAX_FROM_OFFICE_SERVER`; an upload in
  progress when the setting changes is refused too; changing it deletes
  nothing and is in the audit log with before and after.
- [ ] The route asks for `client_messages.manage`, as the tab's others do.
- [ ] The upload button and the bookmark's page say the office server sends
  the figures. Commit.

### Task 5: one save for both ways in

**Files:** modify `lib/services/tax-claim.service.ts`, `lib/tax-claims.ts`, the schema.

**Produces:** `replaceClaims(tx, client: { id, companyId }, claims: ClaimDraft[]): Promise<{ added: number; changed: number; gone: number }>`;
`ClientTaxPosition.fromServer Boolean @default(false)`, on `TaxPosition` too.

- [ ] Lift the compare, delete and write out of `saveTaxFile`, which calls
  it. Every existing tax test passes, changed only to expect the new
  field. An upload saves `fromServer: false`. Commit.

### Task 6: receiving a client

**Files:** create `lib/tax-server/received.ts` and its test,
`lib/services/tax-server-receive.service.ts`, `lib/tax-server-receive.db.test.ts`,
`app/api/tax-server/clients/route.ts` (`maxDuration = 60`).

**Produces:**
- `readClientSent(body: unknown): ClientSent | { problem: "unreadable" | "too_many" }`
- `readClaims(items: unknown[]): { claims: ClaimDraft[] } | { refused: { claimNumber: string | null; code: TaxMistakeCode | "unreadable" } }`
- `readNotices(kind: "LETTER" | "ALERT" | "BELL", items: unknown[]): { notices: NoticeDraft[] } | { refused: "unreadable" | "repeated" }`
- `NoticeDraft = { number: string; title: string; text: string | null; importance: string | null; day: string | null; fileReady: boolean }`; an
  alert's type is its title
- `receiveClient(server, sent, now, origin): Promise<{ matched: boolean; sections: Record<string, "saved" | "refused" | "kept"> }>`
- `model TaxServerClient { id, companyId, taxNumberKey, taxNumber, name, lastRunId, lastSentAt, unfinished (Boolean), problem? }`, unique on company and key.
- `model ClientTaxSection { clientId, companyId, kind, readAt?, triedAt, error? }`, id `[clientId, kind]`, kinds `CLAIMS | LETTERS | ALERTS | BELL`.

- [ ] Reader tests: claims reuse `sentClaim`, `claimProblems` and
  `isOpenClaim`; a paid claim is left out rather than refused; an amount
  that doesn't add up refuses the section and names its claim; one number
  twice refuses it; in notices, one number with two texts is `"repeated"`,
  the same line twice is kept once; over 2,000 items is `too_many`.
- [ ] Database tests, claims:
  - matched whatever the zeros at the start; an archived client isn't updated;
  - a number Nizmo doesn't know writes only its `TaxServerClient` row;
  - `ok: false`, or a claim that can't be read, keeps the old claims and
    their date, and sets `unfinished`;
  - `ok: true` with no items clears them;
  - `readOn` after today where the company is refuses the request; before
    the figures' own day, claims are `"kept"`;
  - the first time a client's claims arrive, no email; later, an email only
    when something was added, changed or gone, once a day at most;
  - the same request twice: the second changes nothing, emails no one and
    adds no audit log entry;
  - with Bookmark on: 409 `TAX_FROM_BOOKMARK`, nothing written.
- [ ] The client's row is held `FOR UPDATE` as an upload holds it. The email
  has no reply address, as a Super Admin's upload.
- [ ] Letters, alerts and bell are read and checked here, and stored from
  Task 9. Commit.

### Task 7: the end of a run, silence, and Not matched (mockups 1, 3, 4, 7)

**Files:** create `app/api/tax-server/runs/route.ts`,
`app/api/tax-server-clients/route.ts`, `lib/services/tax-server-alerts.ts` and
its database test, `components/tax-server/NotMatchedPage.tsx`,
`app/(dashboard)/dashboard/clients/not-matched/page.tsx`; modify
`app/api/records/check-expiry/route.ts`, `TaxServerCard.tsx`, `TaxPosition.tsx`.

**Produces:** `finishRun(server, run)`,
`runSummary(companyId): Promise<{ updated: number; unfinished: { name, problem }[]; notMatched: number }>`,
`matchClient(user, { taxNumber, clientId })`, `TaxServerAlerts.check(now)`.

- [ ] Tests: a client that failed whole is counted as not finished; Not
  matched counts numbers sent in the last 30 days with no client, so a run
  of one client doesn't hide the rest; matching saves the number on the
  client, needs `tax.manage`, and is refused for an archived client or one
  that already has another number.
- [ ] Silence: the daily check raises one red notification after 3 days,
  only with Office server on, to holders of `tax.manage_server` where the
  company sets it up, otherwise to the Super Admin. The next call from the
  server marks it read. Two checks at once raise it once.
- [ ] Newly sent numbers with no client: one notification a run to holders
  of `tax.manage`, opening the Not matched page.
- [ ] The tiles, See the problems, Match, and "sent by the office server
  today at 7:12 am" on a client's page.
- [ ] Send a made-up run with a script against the local app, then a browser
  check. Commit, open PR 2.

---

## PR 3: letters, alerts and bell notifications for staff

### Task 8: the table

**Produces:** `model TaxNotice { id, companyId, clientId, kind, number, title, text?, importance?, day?, fileReady, firstSeenAt, visibleAt?, createdAt, updatedAt }`,
unique on `[clientId, kind, number]`, index on `[clientId, day]`.

- [ ] Migration with row level security, and the audit coverage list.

### Task 9: storing them, and telling staff

**Files:** modify `tax-server-receive.service.ts`; create `lib/tax-notice-words.ts` and its test.

**Produces:** `saveNotices(tx, client, kind, notices, now): Promise<{ added: TaxNotice[]; first: boolean }>`.

- [ ] Database tests: a number seen before is updated, never announced; one
  that drops off the portal stays; a letter whose file arrives later only
  changes `fileReady`; a client's first list of each kind is quiet, and its
  second isn't; a refused kind doesn't stop the others.
- [ ] One notification for each client in each run, "2 new letters, 3 new
  alerts", or the claim that couldn't be read. To the client's responsible
  accountant while they're at work and may see tax positions, otherwise to
  holders of `tax.manage`. The same claim that can't be read is told once,
  not every day (`ClientTaxSection.error` is compared). Counts use
  `countOf`, all six Arabic forms.
- [ ] Until PR 4, everything stays for staff only. Commit.

### Task 10: the list on a client's page (mockups 7, 11)

**Files:** create `app/api/tax-notices/route.ts`, `components/tax/TaxNotices.tsx`; modify the client's page.

- [ ] Paged, newest first, with the filter All, Letters, Alerts,
  Notifications. Asks for `tax.view`. Another company's client: 404.
- [ ] "Its file isn't on the server yet" under a letter with no file. A kind
  whose last read failed says so, with the date of what's shown.
- [ ] Browser check. Commit, open PR 3.

---

## PR 4: the client's portal and its settings

### Task 11: show, hide, and what's automatic

**Files:** create `lib/tax-notice-settings.ts` and its test,
`app/api/tax-notices/[id]/route.ts`; modify the receive service, the schema,
`lib/services/client-notifications.service.ts` (the preview's types too).

**Produces:** `Company.taxLettersAutomatic`, `taxAlertsAutomatic`,
`taxBellAutomatic`, each `Boolean @default(true)`;
`mayChangeTaxNoticeSettings(actor, ownerIds: readonly string[]): boolean`;
`setNoticeVisible(user, id, visible: boolean)`.

- [ ] Who may change them, tests: the Super Admin; an owner; an Admin where
  there's no owner; not an Admin once there's one; nobody else.
- [ ] Database tests: with Automatic, a new line is visible at once and the
  client gets one portal notification a run, naming the kind and the title
  for one line, counts for more; with When staff show it, neither, until
  Show to client is pressed; a client's first list is never automatic;
  changing a setting changes no line already there.
- [ ] Show and Hide ask for `tax.manage` and are in the audit log. Hiding
  deletes the client's notification that names that line. Pressing Show
  twice notifies once. Commit.

### Task 12: the portal tab and the Notifications tab (mockups 5, 6, 8, 10, 12 to 16)

**Files:** create `app/(portal)/portal/tax-authority/page.tsx`,
`components/portal/PortalTaxNotices.tsx`, `components/tax-server/TaxNoticeSettingsCard.tsx`,
`app/api/company-messages/tax-notices/route.ts`; modify `PortalTabs.tsx`,
`lib/company-settings-tabs.ts`, `lib/company-settings-access.ts`.

- [ ] The portal page takes its viewer from `portalPageViewer()`, so the
  staff preview works, and reads only lines with `visibleAt`. Test: a hidden
  line, another client's line and "file not on the server" never reach it.
- [ ] "New" on a line for 3 days after it was shown. The tab shows only once
  the client has had a line shown, so a company on Bookmark sees no change.
- [ ] The settings tab `notifications` opens for the company's Admins, where
  the package has the client portal. With an owner, other Admins see it
  locked: "The company's owner changes these: …", naming every owner.
- [ ] Browser check of every mockup, the staff preview included. Commit,
  open PR 4.

---

## PR 5: the program (m7mdesadek/SadekSapExtractor)

Needs the owner's word before anything is pushed there.

### Task 13: what it reads can be trusted

**Files:** modify `agent/portal.py`, `agent/collect.py`, `tests/test_agent.py`.

- [ ] `payment_claims()`: a 200 answer whose `data` isn't a list, or has no
  `items`, raises, so the section is failed and not empty. Test with the
  stand-in portal: `{}` fails; `{"data": {"items": []}}` gives no claims.
- [ ] Bell notifications: where two on one list have one number and
  different texts, all of that list's numbers are made from title, text and
  date. Commit.

### Task 14: pairing and sending

**Files:** create `agent/nizmo.py`, `tests/test_nizmo.py`; modify
`agent/__main__.py`, `agent/gui.py`, `config.example.yaml`, `README.md`;
delete `agent/uploaders.py`.

**Produces:** `pair(url, code) -> str`,
`client_payload(company, out, store, run_id, read_on) -> dict`,
`send_run(cfg, store, companies, results, failures, run_id) -> dict`;
the command `python -m agent nizmo pair` and a "Connect to Nizmo" button.

- [ ] The token is kept in Windows Credential Manager through `keyring`, as
  the passwords are, never in a file or the log.
- [ ] Payload tests: claims come from this run's `out["claims"]`, not the
  store, which keeps an old due date when only the date changed; what
  remains is المبلغ المستحق, what's paid is قيمة المطالبة less it;
  تاريخ انتهاء المطالبة is sent as `dueDate`; "-" is sent as null;
  no password, file path or PDF is in it.
- [ ] Letters, alerts and bell come from the store. A section
  `section_status` says failed is sent with `ok: false`. One switched off in
  the config is left out. Every date is sent as `YYYY-MM-DD`, or null where
  it can't be read.
- [ ] Sent once the browser is closed, one client at a time, then the run's
  end. A 5xx, 429 or lost connection is tried 3 times. A 401 stops and says
  to pair again. A failure to send never fails the run: the next one sends
  whole lists again.
- [ ] Commit, open PR 5 for the owner's partner to review.

### Task 15: the first real run

- [ ] With the owner, on one client: compare the claims, one claim's last
  day to pay, and the letters with the portal.
- [ ] Look at the bell notifications' numbers and the alerts' field names
  (`TAX_SERVER_PLAN.md` §10), with nothing copied into a repository.
- [ ] Then every client, then switch the company to Office server for good.
