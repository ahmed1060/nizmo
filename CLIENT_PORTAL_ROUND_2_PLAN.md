# Client portal, round 2: plan

The second round of the client portal (`CLIENT_PORTAL_PLAN.md` built the
first). It adds five things to the portal, and a short list of other Nizmo
points:

1. **Documents:** the company picks which of a client's record sections the
   client sees; the client reads them in the portal.
2. **Statements:** issuing a statement keeps it with the company's people;
   a second person approves it, and only then the client sees it.
3. **Client notifications:** a bell in the portal for everything new, and
   email for urgent things only.
4. **Two-factor sign-in** for the client's people.
5. **See it as the client does:** a read-only preview of a client's portal
   for the company's people.
6. **Other Nizmo points:** a mobile number for every employee.

Every decision below was made by the product owner on 2026-12-18 and
2026-12-19, on calls, and is marked **Decided**. The build and merge status is recorded in §7.
`CLIENT_PORTAL_ROUND_2_HANDOFF.md` says where the work stands and what to do next.

Screen text is given in Arabic, as the app shows it. Where an existing
translation key already says it, the key is named; new strings follow the
same formal wording (`lib/translations/ar.ts`), never colloquial Egyptian.
Mockups were reviewed with the owner on a page that used the app's real
`components/ui/ui.css` and tokens; each screen below is described as the
user sees it, built from the existing blocks in `components/ui`.

Out of this round: tax returns (الإقرارات) and a record of each tax
payment. Neither exists in Nizmo today: returns need a new table and a way
for staff to enter them; payments need a row per payment (today a claim
keeps only its paid total, and a claim paid in full is not kept).

---

## 0. What exists today (main after #566)

| Part | Today | Missing for this round |
|---|---|---|
| Portal | Tax position page, its statement (`كشف الموقف الضريبي`), change password. One top bar (`ui-portal-topbar`), no tabs, no bell. | Tabs between pages; a bell. |
| Client records | Sections (`RecordSection`: id, title, clientId), each record with text, files, expiry date and reminder. Files are in public storage behind a long link. | Choosing what the client sees; a safe way to open files from the portal. |
| Client statement | Preview for any period; `إصدار كشف الحساب` saves a fixed copy (`IssuedClientStatement`) with receipts and logo, locks the client expenses in it (`ClientExpense.issuedAt = issuedAt`), and writes `ISSUE_CLIENT_STATEMENT` to the audit log. | The button shows only when the period has client expenses; staff see only the latest copy (`آخر كشف حساب صادر`); who issued it isn't kept; no approval step; "with receipts" (`?receipts=0`) and the view (`?by=name`) are display choices only, not saved with the copy, which always keeps every receipt; an expense has no link to the copy that locked it (only the same `issuedAt`). |
| Two-factor sign-in | Staff and Super Admin: authenticator app, email code instead, trust this device 30 days, the 6-box code screen (`CodeBoxes`). | Not for client accounts (`ClientAccount` has no MFA fields). |
| Notifications | Bell for staff and Super Admin (`Notification`: userId or superAdminId, a CHECK keeps exactly one). Push only to the staff check-in app. Clients get one email: the tax position update (`lib/services/tax-update-email.service.ts`), no amounts. | A bell in the portal; email for the urgent events. A "sign-in from a new device" email does not exist in Nizmo today, not even for staff. |
| Preview | Super Admin previews the dashboard as a role (ROLES_PLAN.md §6.6), read-only, every write refused, with `PreviewNote` (`إنهاء المعاينة`). | Previewing the portal as a client. |
| Staff phone | `User.whatsappNumber`, optional, set on the profile card `التواصل مع العملاء` (`profile_whatsapp_*`), stored with its country code. A client's responsible accountant (`ClientAccountant`) is shown on the client's page with that number, and the portal's `التواصل مع المحاسب` opens WhatsApp on it, read live. | The number is optional, so a client whose accountant has none gets no contact button. |

---

## 1. Documents (Decided)

### What the client sees

A new portal tab, **المستندات**. The page header: overline = client name,
title `المستندات`, subtitle `المحاسب المسؤول: {name}`, primary action
`التواصل مع المحاسب`. One card per shared section (card title = section
title, subtitle = record count), with the section's records as rows
(`ui-rows ui-rows-flush`):

- the record's text (`ClientRecord.content`) as the title (`ui-item-title`), as on the staff screen;
- `ينتهي في {date}` as its detail, or `بلا تاريخ انتهاء`;
- its current files (`ui-files`), each opening in a new tab;
- at the row's end, the existing expiry badge: `ينتهي قريبًا` (waiting),
  `منتهٍ` (problem, with its icon), nothing when far off.

Read only: the client adds, edits and deletes nothing. A client with no
shared section sees `لم يشارك المكتب أي مستندات بعد`.

### What staff do

On the client's page, card `الأقسام` (SectionsCard): each section row's
`إجراءات أخرى` menu gets **إظهار للعميل** or **إخفاء عن العميل**. A shown
section carries the badge **ظاهر للعميل** (good) next to its record count
chip. No switch, and no tabs on the client's page: the page stays one long
page as today.

`إظهار للعميل` asks first: «سيظهر قسم {section} بكل سجلاته وملفاته لأشخاص
{client} في البوابة». `إخفاء عن العميل` hides it at once.

### Rules

- Every section starts hidden. Nothing reaches the client without a choice.
- Shown per section, whole; a new record in a shown section shows at once.
- The client sees each record's text, current files, expiry date and state,
  and nothing else: not who added or edited it, its history, renewal tasks,
  or files replaced at renewal. A record waiting for its renewed document
  shows as `التجديد قيد التنفيذ`.
- Files open through a portal route that checks the person belongs to the
  same client and the section is shown, then sends the file. The storage
  link never reaches the browser.
- Every show and hide is written to the audit log.
- Adding a record to a shown section sends one bell alert, including when
  the new record already has files: «أُضيف سجل جديد إلى قسم «{section}».»
  Adding files to an existing visible record sends one bell alert:
  «أُضيف ملف جديد إلى قسم «{section}».»

### Data and permissions

- `RecordSection`: `sharedWithClientAt DateTime?`, `sharedById String?`.
  Additive only.
- New permission **مشاركة السجلات مع العميل** `records.share`, company
  scope, given at migration to roles that hold `records.edit`.
- Part of the client portal for every company that has it; nothing of it
  shows to a company without the portal (Decision 9).

---

## 2. Statements (Decided)

Two separate steps. **Issue** (`إصدار كشف الحساب`) fixes the statement
and locks its expenses; it stays with the company's people. **Approve**
(`اعتماد الكشف`), by someone else, shows it to the client in the portal's
**كشوف الحساب** tab. The client sees every approved statement, newest
first, each exactly as it was issued: with receipts or without.

| State | Badge | Who sees it |
|---|---|---|
| Issued | `بانتظار الاعتماد` (waiting) | Staff only |
| Approved | `معتمد` (good) | Staff and the client |

### Staff: the statement page

`كشف الحساب` on the client's page opens the statement page as today
(header `كشف حساب العميل`, subtitle client name, back link to the client,
primary `إصدار كشف الحساب`; tabs `كل المستحقات` / `حسب اسم التكلفة`; the
`مع الإيصالات` checkbox; the hint `يتيح إصدار كشف الحساب حفظ نسخة
وإتاحتها للطباعة.`). Under it, a new card **الكشوف الصادرة** (subtitle:
count, and `يظهر للعميل في البوابة ما اعتُمد منها فقط`) replaces the
single `آخر كشف حساب صادر` button. A table (`ui-table`), newest first:

| Column | Content |
|---|---|
| الكشف | `كشف {n}`: its order among this client's statements |
| الفترة | the period |
| النوع | badge `مع الإيصالات` or `بلا إيصالات` (neutral) |
| تاريخ الإصدار | issue date |
| أصدره | who issued it; `غير مسجّل` for copies issued before this round |
| الحالة | `بانتظار الاعتماد` / `معتمد` |
| تاريخ الاعتماد | approval date, or `—` |
| (actions) | `عرض` (secondary, sm); `اعتماد الكشف` (primary, sm) on a waiting statement; the row menu `إجراءات أخرى` |

The row menu holds `إلغاء الاعتماد` on an approved statement, and
`حذف الكشف` (danger) on the client's latest statement only, while it is unapproved and none
of its linked client expenses has been collected.

Dialogs (`Dialog`, actions `إلغاء` + the act):

- **اعتماد الكشف:** «سيظهر كشف {n} عن الفترة {period}، {مع الإيصالات|بلا
  إيصالات}، لأشخاص {client} في البوابة، ويصلهم تنبيه بذلك.» Primary
  `اعتماد الكشف`. The alert sentence is added in PR 2 when alerts ship.
- **إلغاء الاعتماد:** «سيختفي كشف {n} عن الفترة {period} من البوابة،
  ويعود «بانتظار الاعتماد».» A required field `السبب` (textarea). Primary
  `إلغاء الاعتماد`.
- **حذف كشف الحساب:** «سيُحذف كشف {n} عن الفترة {period}، وتعود مصروفات
  العملاء الواردة فيه قابلة للتعديل.» A required field `السبب`. Danger
  `حذف الكشف`.
- The existing issue confirmation keeps its text and adds: «لن يظهر الكشف
  للعميل قبل اعتماده».

### Client: the statements tab

Portal tab **كشوف الحساب**. Header: overline client name, title
`كشوف الحساب`, subtitle `الكشوف المعتمدة من المكتب، الأحدث أولًا.`,
primary `التواصل مع المحاسب`. Card `الكشوف المعتمدة` (subtitle count), a
table newest first by approval date: `الكشف`, `الفترة`, `النوع`,
`تاريخ الاعتماد`, `إجمالي مستحقات هذه الفترة`, `إجمالي غير المحصّل`, and
the actions `عرض الكشف` (secondary, sm) and `تحميل الكشف` (quiet, sm).
Statements not approved never show.

`عرض الكشف` opens the fixed copy in its own tab, like the tax position's
statement today: header `كشف حساب العميل` with `كشف {n} · تاريخ الاعتماد
{date}`, primary `طباعة`, and the existing `StatementSheet` (`ui-doc`):
head with company and `كشف حساب العميل، كل المستحقات`; details `العميل`,
`الفترة`, `تاريخ الإصدار`; the table `التاريخ`, `البند`, `المدفوع`,
`رسوم الخدمة`, `الإجمالي`, `الحالة` (`محصّل` / `غير محصّل`); lines
`إجمالي مستحقات هذه الفترة`, `المحصّل منها`, total `إجمالي غير المحصّل`.
Receipts show only on a statement issued with receipts.
`تحميل الكشف` opens the print dialog to save a PDF.

### Rules

- Issue as today, but allowed for any period with charges, not only when
  it has client expenses: a statement with task costs only can be issued.
- An issued statement is hidden from the client until approved; approving
  changes nothing in it.
- **The person who issued a statement can't approve it** (Decision 1). The
  approve button doesn't show for them, and the server refuses it.
- The copy is fixed: collecting after it doesn't change it; the next
  statement carries it.
- Statements issued before this round show as `بانتظار الاعتماد`; staff
  approve the ones they want. The portal renders those legacy copies in
  كل المستحقات, بلا إيصالات, since neither choice was recorded at issue.
- **Undo approval** is allowed with a written reason: it leaves the portal
  and goes back to `بانتظار الاعتماد` (Decision 2). Its notification leaves
  the client's bell; no new notification is sent.
- **The client sees it as issued** (Decision 3): with its receipts if issued
  with receipts, none if issued without. The choice, and the view
  (every charge / by cost name), are saved at issue time. A copy issued
  without receipts keeps no receipt links.
- Receipts open from the portal through a route that checks the client,
  like documents. PR 1 delivers this route for receipts and PR 3 reuses
  the file-serving logic for documents.
- **Delete** (Decisions 11 to 13): only the client's latest statement; an
  approved one must be unapproved first; a written reason is required.
  A collected client expense linked to the statement prevents deletion,
  even after approval is undone. If a collection was recorded by mistake,
  someone with collection permission can undo it while the statement
  exists. Deletion removes the statement lock. The existing company
  setting and permission still govern corrections to approved expenses.
  The fixed copy is removed (its receipt and logo files are then free for the existing
  cleanup in `maintenance.service.ts`, as `cost-receipts.ts` counts a
  statement's receipts as held). Only the latest, because each statement's
  opening balance carries the older uncollected expenses.
- Issue, approve, undo approval and delete are each written to the audit
  log, with the reason where there is one.

### Data and permissions

- `IssuedClientStatement`, new columns: `issuedById`, `withReceipts`,
  `view`, `approvedAt`, `approvedById`, `unapprovedAt`, `unapprovedById`,
  `unapprovedReason`.
- `ClientExpense.issuedStatementId`: the copy that locked it, set at issue,
  so delete unlocks exactly those rows. Today the only link is the shared
  `issuedAt`. Backfill for existing copies by `clientId` + `issuedAt`.
- Additive only. A production migration needs the owner's own yes.
- Issue: unchanged (`mayIssueClientStatement`: view and set dues,
  company-wide). No new permission.
- New **اعتماد كشف الحساب** `client_statements.approve`, company scope,
  for the company's built-in Admin role (المدير) and Super Admin only
  (Decision 1). Undo approval uses the same permission.
- New **حذف كشف الحساب** `client_statements.delete`, company scope. The
  built-in Admin and Super Admin hold it by default. The server refuses
  deletion when the statement is older, approved, has a collected client
  expense, or is missing a reason.
- Portal: the client reads only its approved statements; the client comes
  from the session, never from the address, as the tax position does.

---

## 3. Client notifications (Decided)

The client's people join the existing notifications: a bell in the portal
top bar for everything new, and email for urgent things only (Decision 8).
A notification says what's new, with no amounts; the details are in the
portal.

### What the client sees

A bell (`ui-bell`, `ui-topbar-count`) in the portal top bar, opening the
existing panel (`ui-notices`): title `التنبيهات`, quiet sm button
`تحديد الكل كمقروء`, the list (icon, text, time, unread dot), `لا توجد
تنبيهات` when empty. Example texts (new keys, formal wording):

- «اعتُمد كشف حساب جديد: كشف {n} عن الفترة {period}.»
- «أصبح قسم «{section}» متاحًا في المستندات.»
- «تنتهي «{record}» خلال {days} يومًا.»
- «حُدّث الموقف الضريبي من بوابة مصلحة الضرائب.»

### What is sent

| Event | Bell | Email |
|---|---|---|
| A new statement approved | Yes | Yes, urgent |
| A document in a shown section about to expire (e.g. commercial register, tax card), by the record's reminder days | Yes | Yes, urgent |
| Tax position updated | Yes | Yes, urgent: the email that exists today |
| Security: two-factor turned on or off, password changed, two-factor removed by staff | Yes | Always, to that person only, even if they turned email off |
| Sign-in from a new device (new to Nizmo; doesn't exist today even for staff) | Yes | Always, to that person only |
| A section newly shown | Yes | No |
| A record or file added to a shown section | Yes | No |

No email per file and no daily digest (Decision 8). The urgent list is the
owner's (2026-12-18).

### Rules

- A notification reaches every active person of the client, except security
  ones, which reach only the person concerned.
- Clicking it opens its place: the statement, the section in documents, or
  the tax position.
- No amounts or claim numbers in email, as in the tax update email today.
- A client never sees a staff notification, and staff never see a client's.
- No email during a preview, or because staff opened the portal.
- A person can turn email off for themselves on their account page; the
  bell stays on, and security alerts always go by email (Decision 10).
  The account menu opens `إعدادات التنبيهات`. The switch is
  `بريد التنبيهات`, with the text «يمكنك إيقاف رسائل التنبيهات. ستظل
  التنبيهات متاحة في البوابة، وستستمر رسائل الأمان في الوصول إلى بريدك
  الإلكتروني.»
- The statement email uses the approved alert text, the existing office
  mail template, and `تسجيل الدخول`.
- No phone push: push reaches only the staff check-in app today.

### Data and permissions

- `Notification`: a third recipient column `clientAccountId` and a
  validated CHECK requiring exactly one of the three recipients. The
  migration also works on databases where the earlier CHECK was absent.
  An invalid existing row stops the migration for review.
- `ClientAccount.emailNotifications Boolean @default(true)`.
- The company setting for the tax update email becomes
  `بريد تنبيهات العملاء` and covers the urgent events, except security
  alerts, which never stop.
- No new permission: a notification follows the act that caused it.

---

## 4. Two-factor sign-in for the client's people (Decided)

The same as staff, nothing new invented.

### Screens

- **Portal: `إعدادات الأمان`**, a new item in the account menu. The card
  `المصادقة الثنائية` from `components/security/MfaSection.tsx` as it is:
  `ui-state-line` with `مفعّلة` / `غير مفعّلة`; off: the note «خطوة ثانية
  عند تسجيل الدخول: رمز من تطبيق مصادقة، مثل Google Authenticator.» and
  `إعداد المصادقة الثنائية`; enrolling: «يُرجى مسح هذا الرمز بتطبيق
  المصادقة، ثم كتابة الرمز المكوّن من ٦ أرقام الذي يظهر فيه.», the QR,
  `تعذّر المسح؟ يمكن كتابة هذا المفتاح بدلاً منه`, the 6 boxes, `إلغاء` and
  `التحقق والتفعيل`.
- **Sign-in:** the existing code step: card `تأكيد الهوية`, hint «يُرجى
  إدخال الرمز المكوّن من ٦ أرقام الذي يعرضه تطبيق المصادقة.», field
  `الرمز` with `CodeBoxes`, `الوثوق بهذا الجهاز لمدة ٣٠ يومًا`, and
  `التحقق`, `إرسال رمز إلى البريد الإلكتروني بدلاً من ذلك`,
  `العودة إلى تسجيل الدخول`.

### Rules

- Optional for each person, unless the company makes it required for all
  its clients' people (Decision 4). When required, setup is asked after
  the first sign-in, before the portal opens.
- A client account's email is already confirmed by its invitation link, so
  the email code works from day one.
- A person who lost both phone and email: staff with
  `client_accounts.invite` remove it from `حسابات بوابة العملاء` on the
  client's page, after entering their own code (step-up), and it is
  written to the audit log (Decision 5).
- Changing the password or turning two-factor off signs other sessions out,
  as today.
- Sign-in from a new browser sends that person a private bell alert and
  email: «تم تسجيل الدخول إلى حسابك من جهاز جديد.» This includes the first
  successful sign-in. Each account is recognized separately in the browser
  while its recognition cookie is present. Clearing cookies or using a
  private window can cause a new alert. Recognition is independent of the
  30-day two-factor trust setting.

### Data and permissions

- `ClientAccount`: `mfaEnabled`, `mfaSecret` (encrypted, as staff).
- `TrustedDevice`: a `clientAccountId` column.
- `Company`: a setting, client two-factor optional or required, changed by
  `client_messages.manage` holders, in the client portal tab of company
  settings.
- Removing a person's two-factor: the existing `client_accounts.invite`,
  high risk, so it asks for the staff member's own code.

---

## 5. See it as the client does (Decided)

`عرض البوابة كما يراها العميل` on the client's page opens the portal in a
new tab through this client's eyes: the same tabs, figures, documents and
statements. Read only, without the client's password.

On top, the existing `PageNote` in the waiting tone: «معاينة بوابة
{client} كما يراها أشخاصها. للقراءة فقط: لا يمكن تغيير أي شيء أثناء
المعاينة.» with the action `إنهاء المعاينة`.

### Rules

- For a whole client, not one person: all its people see the same.
- Every write is refused, and no notification is marked read, as in the
  role preview. The WhatsApp button shows but opens nothing; the account
  menu, change password and security don't show.
- Unapproved statements don't show. The bell shows the client's
  shared notifications, once per event. It has no unread count or personal
  security alerts. The owner approved this whole-client view.
- Start and end are written to the audit log with the staff member and the
  client.
- Ends after 30 minutes, at `إنهاء المعاينة`, or at sign-out; a new one can
  be started (Decision 7).
- Staff enter the portal only through a preview, and a client never enters
  the dashboard, as today.

### Data and permissions

- No new table: the preview lives in the staff member's signed session,
  like the role preview, with the client and its start time. Existing
  audit entries track starts and ends, including unattended timeouts.
- New **عرض البوابة كما يراها العميل** `client_portal.preview`, company
  scope, given at migration to roles that hold `client_accounts.view`;
  Super Admin always (Decision 6).

---

## 6. Other Nizmo points

Not portal pages; added to this plan on 2026-12-19 and built with it.

### 6.1 A mobile number for every employee (Decided)

Every employee has a mobile number. The number is required when creating
a new employee account. Existing employees without a number are asked for
it at their next sign-in, before the dashboard opens.

The screen, in the sign-in layout (`ui-signin`): the company mark, title
`إضافة رقم الهاتف المحمول`, the note «يُرجى إضافة رقم الهاتف المحمول
للمتابعة. يظهر هذا الرقم لأشخاص العملاء الذين يكون هذا الحساب محاسبهم
المسؤول، ويمكن تغييره لاحقًا من الصفحة الشخصية.», the field
`رقم الهاتف المحمول` (type tel, `dir="ltr"`, placeholder `01xxxxxxxxx`,
hint «رقم مصري يبدأ بـ01، أو برمز الدولة (+).»), primary `حفظ ومتابعة`
and quiet `تسجيل الخروج`.

**The mobile number is the WhatsApp number: one number** (owner,
2026-12-19). So no new column: `User.whatsappNumber` is labeled
`رقم الهاتف المحمول` on screen (the profile card and the client's page),
and becomes required at sign-in.

Rules:

- The same rules as the WhatsApp number today (`lib/whatsapp-number.ts`):
  Egyptian starting with 01, or with a country code; kept with its country
  code.
- The screen comes after the password and two-factor and can't be skipped.
- Changed later from the profile page; it can't be cleared once required.
- Every add or change is written to the audit log, as today
  (`audit_field_whatsappNumber`).
- No new permission: the employee changes their own, and whoever edits
  employees today can too.

### 6.2 The responsible accountant's number on the client

When a client's responsible accountant is picked, their number shows on
the client automatically, and the portal's `التواصل مع المحاسب` opens
WhatsApp on it. **This exists today**: the client is linked to the
accountant and the number is read from their account
(`components/tax/ResponsibleAccountant.tsx`, `ContactWhatsApp.tsx`). What
was missing is that the number was optional; 6.1 closes that.

On the client's page, the accountant panel reads: field `المحاسب المسؤول`
with the hint «الاسم يظهر للعميل في صفحته، وزر التواصل يفتح واتساب على رقم
المحاسب نفسه.», then `رقم الهاتف المحمول لـ{name}` with the number, and
`يُغيَّر من الصفحة الشخصية`.

- The number is read from the accountant every time, never copied onto the
  client: a changed number, or a changed accountant, shows on all their
  clients at once.
- The client's own `رقم الهاتف المحمول` (`Client.mobileNumber`) is a
  different field and stays as it is.

Confirmed with the owner: the number is required for every employee at
account creation. The accountant's current number is read from their
profile as described above.

---

## 7. Build order

The list below is also the merge order. The first PR targets `main`. Each
later PR targets the preceding PR's branch while the stack is open. Record
each PR link here when it opens, and wait for the owner's review before
starting the next PR. Each is self-reviewed before opening and reviewed
by Codex. The owner handles merging. A production migration waits for its
own yes.

1. **Portal tabs and statements:** tabs under the top bar; issue any period
   with charges; keep who issued, with receipts and the view; the issued
   list with states; approve, undo approval and delete with their
   permissions; the client's statements tab. Columns on
   `IssuedClientStatement`, one on `ClientExpense`.
   [PR #568](https://github.com/ahmed1060/nizmo/pull/568) targets `main`
   and is first in the merge order. It is open for review.
2. **Client notifications:** the portal bell, urgent email, and the first
   event: a statement approved. Columns on `Notification` and
   `ClientAccount`. [PR #569](https://github.com/ahmed1060/nizmo/pull/569)
   targets the statements branch and is second in the merge order.
3. **Documents:** show/hide on sections, `records.share`, the documents tab,
   protected document downloads using the shared file logic from step 1,
   and document notifications. Columns on `RecordSection` and an
   email-delivery queue for expiry reminders.
   [PR #570](https://github.com/ahmed1060/nizmo/pull/570) targets the
   notifications branch and is third in the merge order.
4. **See it as the client does:** after the tabs and bell exist, so all can
   be previewed. The permission, the preview note, refusing writes.
   [PR #571](https://github.com/ahmed1060/nizmo/pull/571) targets the
   documents branch and is fourth in the merge order.
5. **Two-factor for the client's people:** the security page, the sign-in
   code step, the company setting, removing from portal accounts, security
   alerts, and the new-device email.
   [PR #572](https://github.com/ahmed1060/nizmo/pull/572) targets the
   staff-preview branch and is fifth in the merge order.
6. **Mobile number for every employee:** the sign-in screen, the label on
   the profile and the client's page.
   [PR #573](https://github.com/ahmed1060/nizmo/pull/573) targets the
   client two-factor branch and is sixth in the merge order.

Each PR updates `CLIENT_PORTAL_PLAN.md` §13 (Later) when it implements
a feature listed there.

---

## 8. Decisions

| # | Question | Decision (2026-12-18 unless noted) |
|---|---|---|
| 1 | Who approves a statement? | A separate permission `اعتماد كشف الحساب`, for the Admin role (المدير) and Super Admin only; whoever issued it can't approve it. |
| 2 | Undo approval after the client saw it? | Allowed with a written reason; it leaves the portal, back to `بانتظار الاعتماد`; audit log. |
| 3 | Receipts? | The client sees it as issued: with receipts or without. The choice is saved at issue. |
| 4 | Client two-factor optional or required? | Optional, with a company setting making it required for all its clients' people. |
| 5 | Who removes it for someone who lost their phone? | Whoever holds `client_accounts.invite`, after their own code; audit log. |
| 6 | Who previews the portal as a client? | A new permission, given at first to whoever sees portal accounts; Super Admin always. |
| 7 | Preview length? | 30 minutes, then it closes; a new one can be started. |
| 8 | Email? | Bell for everything. Email only for: security alerts (incl. new-device sign-in), a document about to expire, a tax position update, a statement approved. No per-file email, no digest. |
| 9 | A separate add-on? | No: part of the client portal for every company that has it; nothing of it shows to one without. |
| 10 | Can a person turn email off? | Yes, from their account page; the bell stays; security alerts always go. |
| 11 | Delete an approved statement directly? | No: undo approval first, then delete. |
| 12 | Reason for delete? | Required, written to the audit log, like undo approval. |
| 13 | Which statement can be deleted? | The client's latest unapproved statement only, with no collected client expense linked to it and with its own permission `حذف كشف الحساب`. |
| 14 | Mobile number = WhatsApp number? | Yes, one number (2026-12-19). |

---

## Change log

- Implemented step 6 on the employee-mobile branch above PR #572. New
  employees need a mobile number when created. An employee with no saved
  number completes the sign-in screen after their other sign-in steps.
  The profile uses the existing WhatsApp field and audit history. The
  accountant panel reads that profile number live. No migration is needed.

- Implemented step 5 above PR #571. The owner confirmed that browser
  recognition is per account and separate from the 30-day two-factor
  trust. Client security alerts are private and reach the account even
  when notification emails are off.

- Implemented step 4 on the staff-preview branch above PR #570. The
  owner approved a whole-client bell with shared events shown once.
  Private alerts and read status are excluded. The portal remains
  read-only, and staff previews expire after 30 minutes.
- Reviewed PR #570. Document alerts reload the page and open the relevant
  section. The owner approved tracking pending document expiry emails in
  the database. The expiry job retries unfinished emails while the record
  is still shared and unexpired, and rechecks company and account email
  preferences before sending.
- Implemented step 3 on the documents branch above PR #569. The owner
  confirmed the use of record text as the title, the new-record and
  new-file alert wording, and one alert when a record is created with files.

- Implemented step 2 on the notifications branch above PR #568. The
  portal bell and email preferences now support statement approvals.
  The existing tax update email respects the personal preference.
- Confirmed the portal notification settings and the approval email copy.
  Confirmed that the recipient migration validates existing records and
  stops on invalid data.
- Implemented step 1 in the statements branch for owner review. Added the
  additive migration and tests for portal visibility, receipts, approval
  and the collected-expense deletion rule.
- Confirmed that a collected client expense blocks deletion of its statement.
- Confirmed the display defaults for legacy statements, the default delete
  permission, the protected receipt route in PR 1 and the alert text in PR 2.
- Confirmed the employee account creation requirement and live accountant
  phone lookup with the owner. Recorded the stacking and merge order.
- **2026-12-19:** The plan written, from calls with the owner on
  2026-12-18 and 2026-12-19 and the reviewed plan page with mockups.
  No code yet.
- **2026-12-20:** Step 1 (PR 568) reviewed before merging and carried with its fixes in a PR of its own: no " · " in the issued statements card, its row menu or the portal's print heading; What's new entries for everyone and for the Super Admin; the permission list's version raised to 33 for the two statement permissions; and the roles database test taught both the statement permissions and Approve client fees (§7.61 of LATER_CHANGES_PLAN.md), which it did not know on main either.
- **2026-12-20:** Codex's review of PR 574: a statement issued before its issuer was kept, whose issue event the audit log has since pruned, can't be approved by anyone ("its issuer is no longer known"), since an unknown issuer isn't proof the approver is someone else; it can be deleted, if it's the latest, and issued again. Approve and Delete statements now need company-wide See charges, as the list they act on does, so the role editor asks for it first.
- **2026-12-20:** Step 2 (PR 569) reviewed before merging and carried with its fixes in a PR of its own: What's new entries for everyone and for the Super Admin; the statement email names the office in its reader's language; the company's Client notification email switch explains again what it sends, now both emails; the roles database test knows the new notification column. Also the "nobody to email" toast says why, and the schema's note on a notification's recipient covers the third kind.
- **2026-12-20:** Step 3 (PR 570) reviewed before merging and carried, merged with main, in a PR of its own. Share records with the client goes, as Codex built it, to every role that holds Edit records (the owner, 20 Dec). Fixes: the permission list's version raised to 34; What's new entries for everyone and for the Super Admin; straight quotes in the English notices; a document's days left in each language's own forms ("1 day", «يوم واحد»، «يومان»، «٥ أيام»); the roles database test knows the new grant. The shared portal email keeps the office's name in its reader's language, the document reminder email too.
- **2026-12-20:** Codex's review of PR 576: a section shared after its records' reminders had gone out to the office reminded the client of nothing, since the overnight job had already marked them. Sharing a section now reminds the client, by notice and email, of each of its records whose reminder window has opened and whose deadline hasn't come; the office isn't told again.
- **2026-12-20:** Codex's second finding on PR 576: a record moved from a hidden section into a shared one, once its reminder had gone out to the office, reminded the client of nothing either. Such a move now reminds the client, as sharing a section does; a move between two shared sections doesn't remind them again.
- **2026-12-20:** Codex's third finding on PR 576: an expiry email still owed (after a failed send, or queued by sharing) was dropped when its record moved between two shared sections, since the queued email still pointed at the old section. Such a move now carries the owed email to the new section, without a second notice or a second email.
- **2026-12-20:** Codex's fourth finding on PR 576: a section shared while the overnight run was reminding its record reminded the client of nothing, since the run decided from the section as it read it before, and sharing's catch-up skips records not yet marked reminded. The run now reads the section again under a lock that waits for a share in progress, so the client is reminded exactly once, by the run or by the share.
- **2026-12-22:** Codex's fifth finding on PR 576: the overnight run held a record and then waited on its section, while deleting a section holds the section and then its records, so the two could deadlock. The run no longer locks the section: sharing now locks the section's records, after the section as deleting does, before its catch-up, so the run and a share still wait for each other and the client is reminded once.
- **2026-12-22:** Codex's sixth finding on PR 576: an owed expiry email was dropped when its record moved between two shared sections just as the email was being sent, since the sender checked the record against the queued email as read earlier. It now holds the record and checks the queued email as it is at that moment.
- **2026-12-22:** Review of PR 571: a session keeps one preview at a time, so a tab showing an earlier one drew the next client's pages under its own client's name. Starting or ending a preview now sends the other preview tabs back to their client's page, a tab come back to checks that its preview is still the session's, and Exit preview ends only the one its tab shows. A blocked pop-up says how to allow it, and the Arabic note names the client's people.
- **2026-12-22:** Review of PR 572: security emails named the office in English to those who read Arabic; they now name it in the reader's language, which the email's type requires. The switch that requires two-factor says that it applies at once, to those signed in too. The Security settings page keeps the space other portal pages have under their heading.
- **2026-12-22:** Codex's finding on PR 578: a client's person who reset a forgotten password wasn't told in the portal or by email, as they are when they change it in the portal. They now are, and the browsers they trusted for two-factor no longer are, as after a change.
- **2026-12-22:** Review of PR 573: the screen that asks for a mobile number says clients' people can see it only where the company has the client portal, and the client's page no longer calls it a WhatsApp number when the accountant has none. The company's mark has space under it on that screen.
