# Later changes: plan

This file holds the second of two plans made from the product owner's list
of 21 November 2026: four changes to discuss once the first plan,
`FIRST_CHANGES_PLAN.md`, is done. It is updated with every decision and
enhancement; the change log at the end records each update.

Each part is marked:

- **Done**: built and merged.
- **Decided**: the product owner agreed to it.
- **Proposed**: suggested, waiting for the product owner's answer.
- **Open**: a question that needs answering before that part is built.
- **Moved**: carried to another plan.

**Where it stands on 26 December 2026:** each part's heading says its own
status. Done: §2, §4, §5, §6, and §7 but for §7.35, to be reviewed again
before it's built.
The names (§3) are done up to step 8m; what comes after it is there.

Status on 27 November 2026: **the owner's points of 26 November (§7) decided; the contract
start date and Recalculate on the Payroll page done (#425), and owners'
mark, permission and pay (#426, step 3a), what they're not asked for
(#427, step 3b1), only Admins as owners, given no new work (#428, step
3b2), and the Owners list (#429, step 3c), so owners are done; clearer
words on Exceptions (§7.11) and payday and the attendance period
(§7.10) done in one PR (#430); the limits on requests (§7.4) done: day
off (#431), every writer waiting for a month's lock as long as an import
may hold it (#432, ATTENDANCE_PLAN.md §12.1), permission hours (#433) and
missions (#434); obligations with a client (§7.7, step 7) done: an
obligation's client (#435), and View obligations on a client's page in
place of a section (#436); a salary change's payroll (§7.13), a fix, under
way, then payroll deductions (§7.12) and salary advances (§7.5), the law's limit decided (§7.9), with a few
points open (§7.12.3); the names (§3) paused after step 8l (#424).** Done: the development database (§4),
each "manage" permission split (§2), the rules between permissions with
their screen test (§5, #369 to #395), and status counts on All users (§6,
#384). The names are decided, their design approved and their limit set
(#397, lowered to 30 characters in #402). Of their steps (§3.1), both
languages are kept (#398), Nizmo's list of names and the rules are done
(#399), and so are the company's spellings, learned (#400), and read for
a name's suggestion (#401), and employees' names on Add employee (#402),
on an employee's page and on one's own profile (#403), in a request to
change one's own name (#404), and on the Employees page (#405), and
clients' names in their form (#406) and on the Clients page (#407), and
the company's name in two languages (#408) and shown in the page's
language to its people and clients (#409), and to the Super Admin on its
own screens for companies (#410) and in the company columns and selects
of the other screens (#411). The other screens' names (step 8) started
with the pickers and filters they share (#412) and the tasks screens
(#413), the bulk upload's template and file (#414) and obligations
(#415), and went on to the Requests page (#424, step 8l).

The first plan is done (#358 to #362). The owner answered on 2026-11-22:
- the development database (§4) is decided, and comes first;
- the company's name and icon (§1) moved to `THIRD_CHANGES_PLAN.md`;
- the names (§3) are for all three, by a free way;
- §2's split and §3's way, as recommended, approved the same day;
- rules between permissions (§5), as recommended, the same day.

On 2026-11-23 the owner asked for status counts on All users (§6), and
approved them with their canvas the same day. They're built before the
grant for companies already there.

## 1. The company's name and icon (Moved)

Moved to `THIRD_CHANGES_PLAN.md` on 2026-11-22, as the owner asked, with
its open questions.

## 2. Each "manage" permission split (Done)

The owner asked to break up every "manage" permission in the roles system.

- **Today there are 11:**
  - `clients.manage`, `client_accounts.manage`, `client_messages.manage`;
  - `charges.manage`, `lists.manage`, `locations.manage`;
  - `obligations.manage`, `salary_adjustments.manage`;
  - `settlements.manage`, `tax.manage`, `attendance.manage_terminals`.
- **Proposed:**
  - each becomes create, edit and delete, and approve where there's
    something to approve;
  - a table of each split comes to the owner first;
  - built two or three permissions to a PR, with each route, its screen
    and `ROLES_PLAN.md`'s tables.
- **Nobody loses access:** a role that had a "manage" permission is given
  every permission it splits into, in a PR of its own, as grants for
  companies already there always are.
- **Open:**
  - how fine: create, edit and delete for all, or by what each one does;
  - which to split first.
- **Decided (approved by the owner on 2026-11-22):** split each by what it
  does, not create, edit and delete for every one. Some have nothing to
  delete, some have something to approve, and three are one job each:

  | Today | Split into |
  |---|---|
  | `clients.manage` | `clients.create`, `clients.edit` (the responsible accountant too), `clients.delete` |
  | `obligations.manage` | `obligations.create`, `obligations.edit`, `obligations.delete`, `obligations.approve` |
  | `locations.manage` | `locations.create`, `locations.edit`, `locations.archive` |
  | `lists.manage` | `lists.rename`, `lists.merge`, `lists.archive` (restore too); adding stays `lists.add` |
  | `charges.manage` | `charges.set` (the fee, or not charged), `charges.collect` (collected, or not) |
  | `client_accounts.manage` | `client_accounts.view`, `client_accounts.invite` (sending again too), `client_accounts.remove` |
  | `salary_adjustments.manage` | `salary_adjustments.add` (a bonus or a deduction), `salary_adjustments.reverse` |
  | `settlements.manage` | `settlements.view`, `settlements.resend` |
  | `client_messages.manage` | stays one: changing the company's messages and the update email |
  | `tax.manage` | stays one: uploading the tax portal's file |
  | `attendance.manage_terminals` | stays one: setting the terminals up, behind the Super Admin's switch |

  - The ones that move money or let outsiders in stay high-risk, each
    part: `salary_adjustments.*`, `client_accounts.invite`.
  - **The order:** after the development database (§4), two or three to a
    PR: clients and obligations first, as the ones used every day; then
    locations, lists and charges; then client accounts, salary
    adjustments and settlements. Then the grant for companies already
    there, in a PR of its own. Since 2026-11-22, the rules between
    permissions (§5) come before locations, lists and charges.
- **How it's built (2026-11-22):**
  - **One PR for each "manage" permission:** clients first (#365), with
    what every split shares, then obligations (#367), then the rest in
    the order above. Each brings its routes, its screens and
    `ROLES_PLAN.md`'s rows.
  - **Nobody loses access in between.** The old permission stays in the
    catalogue, marked as split into its parts:
    - a role still holding it is read as holding each part, at its
      scope: when a session's grants are loaded, and wherever a role's
      grants are shown or compared;
    - it isn't offered in the role editor any more, and saving a role,
      or a template, writes the parts in its place;
    - the catalogue's version goes up, so every session reloads its
      grants once.
  - **Then the grant for companies already there** rewrites each role's
    rows from the old permission to its parts, and after it the old
    permission is removed and its code retired.
  - **Clients (#365):**
    - `clients.create`: adding a client;
    - `clients.edit`: changing its details, and picking its
      responsible accountant;
    - `clients.delete`: deleting or archiving one, deleting an archived
      one for good, and restoring one from the archive.
    - None is high-risk, as `clients.manage` isn't.
    - **Two names used before:** until 4 November 2026, `clients.edit`
      and `clients.delete` meant editing and deleting records. The
      migrations renamed every role's and template's grants to
      `records.edit` and `records.delete`, and the triggers that kept
      renaming them are gone (`lib/records.db.test.ts`), so no role
      gains anything. Checked read-only on the live database on 22
      November: no role, template, access review or audit-log line names
      either.
  - **Obligations (#367):** an obligation has no details to change once
    it's made, so the parts follow what can be done to one:
    - `obligations.create`: adding one, with its people;
    - `obligations.edit`: handing it to other people, moving it along as
      a manager (back to Pending, archived, or completed for someone
      deleted), and removing other people's attachments;
    - `obligations.approve`: approving or rejecting one handed in, and
      changing one already approved, which takes back its points;
    - `obligations.delete`: deleting one.
    - Each is for the whole company or a team, as `obligations.manage`
      was, and keeps its rules: held for a team, it reaches the team's
      obligations only; held for the company, never one's own to approve
      or delete. The built-in Admin holds all four for the company, the
      Team Leader for their team. None is high-risk.
  - **Locations (#377):** adding one has had a permission of its own since
    the Locations page, `locations.add` (`CLIENTS_PLAN.md` §2.9), so it
    stays, as `lists.add` does: the table's `locations.create` would be
    the same thing twice. `locations.manage` splits into two:
    - `locations.edit`: changing one's name, pin and radius, making one
      its client's HQ, and changing a client's HQ in the client form;
    - `locations.archive`: archiving one, and restoring it.
    - Each is for the company, as `locations.manage` was. The built-in
      Admin holds both, and the Team Leader neither, as before. Neither is
      high-risk.
  - **`locations.add` renamed `locations.create` (#378),** as the owner
    asked on 2026-11-23, to match the table and the other areas' adding.
    It's done as a split into one, with the same machinery, so nobody
    loses access and no migration is needed now:
    - `locations.create` has a code of its own, and does all that
      `locations.add` did: adding a location on the Locations page, a
      client's page or the task form. Its name stays "Add locations".
    - `locations.add` stays in the catalogue, split into
      `locations.create`: a role still holding it, which is every
      company's built-in Admin and Team Leader today, is read as holding
      `locations.create`, and saving it writes the new name.
    - The catalogue's version goes up, so every session reloads once.
    - Its rows are rewritten with the grant for companies already there,
      and its code retired with the others.
  - **Saved lists (#379):** adding a name stays `lists.add`, as the table
    says. `lists.manage` splits into three:
    - `lists.rename`: renaming a name;
    - `lists.merge`: merging a name into another of its list;
    - `lists.archive`: archiving a name, and restoring it.
    - Each is for the company, as `lists.manage` was, and none is
      high-risk. The Saved lists page opens for whoever holds any of the
      three, and its menu offers each name only what's held.
    - **None includes adding.** `lists.manage` did: adding a name isn't
      needed to rename, merge or archive one, so a role given one part
      isn't given adding with it. Nobody loses adding: every role saved
      with `lists.manage` was saved with `lists.add` too, and the page
      offers Add name to whoever holds it. Checked read-only on the live
      database on 23 November: of its 3 roles, the one holding
      `lists.manage` holds `lists.add`, and there are no templates.
      Saving a role or template that still names `lists.manage` keeps
      `lists.add` with its parts, as a split one's `implies` now come with
      its parts.
    - The built-in Admin holds all three; the Team Leader and Employee
      add names, as before.
  - **Charges (#380):** marking charges collected, or not, has had a
    permission of its own since the Charged to clients tab,
    `charges.collect` (`CLIENTS_PLAN.md` §6.6), high-risk as it moves
    money, so it stays. What `charges.manage` did is the table's other
    part, so it's named `charges.set`, as a split into one, as #378 did
    for `locations.add`:
    - `charges.set`: setting a charge's service fee, typed as the fee or
      as the total, and leaving a cost off its client's bill, or charging
      it again;
    - for the company, as `charges.manage` was, and not high-risk. The
      built-in Admin holds it; a role still holding `charges.manage` is
      read as holding `charges.set`, until the grant for companies
      already there.
  - **Client accounts (#381):** `client_accounts.manage` splits into three:
    - `client_accounts.view`: seeing a client's people who sign in to the
      client portal, on its page, and how many go with it where Delete
      permanently names them;
    - `client_accounts.invite`: adding one, as invited, and sending their
      invitation again. It lets someone from outside the company in, so
      it stays high-risk and asks for the step-up code, as the table says;
    - `client_accounts.remove`: removing one, which takes their sign-in
      away. Not high-risk, as the table keeps only inviting so, so it no
      longer asks for the code.
    - Each is for the company, in a package with the client portal, as
      `client_accounts.manage` was. Seeing includes seeing clients;
      inviting and removing include seeing the people. The built-in Admin
      holds all three. Checked read-only on the live database on 23
      November: only the built-in Admin role holds `client_accounts.manage`,
      there are no templates, and no client has people who sign in yet.
  - **Salary adjustments (#382):** `salary_adjustments.manage` splits into
    two, by what each does to someone's pay:
    - `salary_adjustments.add`: adding a bonus or a deduction to someone's
      month;
    - `salary_adjustments.reverse`: undoing one, both ways there are to:
      rolling back one made by mistake, and reversing one that was right
      when it was made. Each stays its own route and its own line in the
      audit log; both take the days off the month the adjustment landed
      on, and neither works once that month is approved.
    - Each moves money, so each stays high-risk and asks for the step-up
      code, as the table says. Each keeps what `salary_adjustments.manage`
      had: for the company, never on one's own pay, including See
      salaries, and needing See employees to reach anyone. Neither
      includes the other: undoing doesn't need adding.
    - The employee list's menu offers Add bonus and Add deduction to
      whoever holds adding; someone's history offers each adjustment's
      Reverse and Roll back to whoever holds reversing.
    - The built-in Admin holds both. Checked read-only on the live
      database on 23 November: only the built-in Admin role holds
      `salary_adjustments.manage`, there are no templates, and no
      adjustment has been made yet.
  - **Settlements (#383):** `settlements.manage` splits into two:
    - `settlements.view`: seeing someone's final settlements in their
      history, and opening the statement;
    - `settlements.resend`: sending the statement by email, or sending it
      again, from the statement's page.
    - Each is for the company, as `settlements.manage` was, and needs See
      employees, as the person is reached from their history. Seeing
      includes See salaries, as `settlements.manage` did; sending includes
      seeing, as it's sent from the statement. Neither is high-risk, as
      `settlements.manage` isn't: a statement moves no money.
    - The statement's page offers Send by email, or Send again, to whoever
      holds sending; whoever holds seeing alone can open it and print it.
    - The built-in Admin holds both. Checked read-only on the live
      database on 23 November: only the built-in Admin role holds
      `settlements.manage`, there are no templates, and no settlement has
      been made yet.
  - **The grant for companies already there (#385):** one migration, for
    every company's roles and for the role templates. It writes down what
    the app has read since each split, so nobody gains or loses anything:
    - each row of a split permission becomes a row for each of its parts,
      at the same scope. A part the role holds already keeps the wider of
      the two scopes;
    - the old rows are deleted, and each role changed goes up a version, so
      its holders reload their grants once;
    - each template naming a split permission names its parts instead, the
      same way;
    - a test checks the parts bring nothing the old permission didn't: what
      each part brings with it or needs first is another part, or something
      the old permission brought or needed too;
    - run again, it finds nothing, and nobody reloads.
    - Access reviews keep the names they were opened with, as they record
      what was held then.
    - The old permissions stay in the catalogue, read as their parts, until
      their codes are retired in a PR of their own (#386).
    - Checked read-only on the live database on 23 November: 13 rows on its
      three built-in roles. The Admin's 9; the Team Leader's `locations.add`
      and `obligations.manage`, for its team; and the Employee's
      `locations.add` and `clients.manage`. No templates. They become 30
      rows of parts, none held already, and the three roles reload once.
    - Reading a role that holds both a split permission and one of its
      parts keeps the wider scope too, as the migration does. Before, the
      app read the part at the split permission's scope, which could be
      narrower. No role on the live database holds both.
    - **It changes the live database** when it's merged, as every
      migration runs as the site is built. Opening it changes only the
      development database, through the preview.
  - **The old permissions retired (#386):** the nine split permissions
    are removed from the catalogue, now that no role or template names
    them. Checked read-only on the live database after #385: none left.
    - Their codes are retired, never handed out again.
    - Reading and writing a split permission as its parts goes too, as
      nothing is split any more. A role or template saved naming one is
      refused, as any name the catalogue doesn't know is.
    - Asking who holds a part asks for the part alone.
    - Their names stay, in both languages, as retired names with their
      codes, so what recorded them still reads in words: two entries of
      the live audit log name one, and an access review opened before
      #385 could too.
    - The catalogue's version isn't raised: every session since each
      split's own raise holds the parts, never the old ones.
    - Nothing changes on the live database. Another database, such as a
      local one, needs #385's migration first, or its roles lose what
      they hold under the old names.

## 3. English and Arabic names (Decided)

The owner asked for names in English and in Arabic, both required, with the
other filled in when one is typed, if that's possible.

- **Today:** a name is kept once, as it was typed: an employee's first and
  last names, a client's name and its owner's, and the company's name.
- **Which names (Decided, 2026-11-22):** all three: employees, clients,
  and the company.
- **Proposed:**
  - each name kept in both languages, and shown in the page's language;
  - required for anything new;
  - one already there is asked for its other language the next time it's
    edited, with a list of the names still missing one.
- **Filling in the other language:** always a suggestion in the field, to
  check before saving, never saved on its own, as one Arabic name has
  several English spellings (Mohamed, Mohammed, Muhammad). Three ways:
  - **rules in the app:** free and needs nothing outside, but weak: Arabic
    is usually written without its short vowels, so محمد comes out as
    "Mhmd";
  - **a list of common names, then the rules:** better for common names,
    and still weak for others;
  - **the Claude API (Anthropic):** the best of the three. It needs an API
    key kept in Vercel, and each name typed is sent to Anthropic, which is
    the owner's decision. It costs a fraction of a cent a name.
- **A free way (Decided, 2026-11-22):** the owner wants one that's free,
  with good results, so not the API, and no name leaves Nizmo.
- **Decided (approved by the owner on 2026-11-22): a list of names, what
  the company saves, then the rules.**
  - **A list written into Nizmo** of about 2,000 common Egyptian and
    Arabic given names, each with its usual Egyptian English spelling
    (محمد Mohamed, أحمد Ahmed, مصطفى Mostafa), and the other way round.
    Written for Nizmo, so there's no outside list or licence to depend on.
  - **Word by word:** an Egyptian full name is a row of given names, its
    father's and grandfather's, so محمد أحمد محمود is Mohamed Ahmed
    Mahmoud. Looking up each word covers most people's full names.
  - **What the company saves teaches it:** each name saved in both
    languages is remembered for that company, word by word, and comes
    first next time. If an office writes Mohammed, it's suggested as
    Mohammed from then on.
  - **Words for businesses,** for clients and the company: شركة Company,
    وشركاه & Partners, للمحاسبة Accounting, للتجارة Trading, مكتب Office,
    and the like.
  - **The rules last,** for a word in neither list, shown as a guess to
    check.
  - **Why:** it's free and instant, works offline, and names stay in
    Nizmo. Most names are common ones, and a rare one corrected once is
    learned.
  - **Weak spots:** rare names and brand names come from the rules and
    need correcting once.
- **A name's length (Decided, 2026-11-23; lowered 2026-11-24):** an
  employee's first and last names take up to 30 characters. They took 15,
  then 40 from #397, which the owner found more than a name needs: a
  first or last name is mostly one word, and at worst a compound of two,
  which fits even spaced (Abd El Moneim Abd El Ghaffar is 28). A name is
  usually longer in English than in Arabic, as its vowels are written
  out: محمد عبد الرحمن is 15 characters, and Mohamed Abdelrahman is 19.
  Lowered in #402, where production's longest was 11.
- **A client's names' length (Decided, 2026-11-24):** a client's name
  takes up to 100 characters, as before, as a business's name can be
  long; its owner's name takes up to 60, lowered from 100, as it's a
  person's whole name, a first and a last name of 30 each. Production's
  one client's are 21 and 15.
- **The design (approved by the owner on 2026-11-23):** the name fields
  drawn on the English and Arabic names canvas, written into `DESIGN.md`
  §5.3: a name in English and in Arabic, and the names still missing a
  language.
- **How a name is kept:**
  - an Arabic column beside each name: an employee's first and last
    names, a client's name and its owner's, and the company's name. The
    column there today keeps the English;
  - a name written in Arabic before today stays where it is, and is
    copied into its Arabic column, so nothing anyone sees changes. Its
    Arabic letters say it has no English yet, so nothing is guessed or
    moved;
  - a client's Arabic name is unique in its company, and a company's
    across Nizmo, as their English names are;
  - a message already sent keeps the name it was written with.

### 3.1 The steps

1. **Both languages kept (Done, #398):**
   - the Arabic columns, and the names written in Arabic copied into
     them;
   - `lib/names.ts`: a name in the page's language (the other one while
     it has only one), and the language a name is missing;
   - the server takes the Arabic names where it takes the English ones,
     not yet asked for. No screen changes.
2. **Nizmo's list of names, and the rules (Done, #399),** in
   `lib/names/` alone:
   - 698 common Egyptian and Arabic given names to start, where about
     2,000 were planned, each with its usual Egyptian English spelling
     first and the others people write (Mohamed, Mohammed, Muhammad),
     read both ways. More can be added at any time, and what the company
     saves fills in the rest (step 3);
   - read as people type a name: without its marks, its hamza or its
     dots, and a name of two words, such as عبد الرحمن, with its space or
     without;
   - the article joined for a person (Elsayed) and spaced for a business
     (El Nour), and El or Al read either way into Arabic, before a name
     of the list or one guessed;
   - business words, each in its place in either language: before the
     name in Arabic and after it in English (شركة Company), after it in
     both (للتجارة Trading), or last in both (وشركاه & Partners);
   - the rules for a word in neither, marked as a guess, a number kept in
     the digits of the language it's written into (النور ٢, El Nour 2);
   - a full name looked up word by word, and nothing suggested for a name
     with any letter of the language asked for already.
3. **What the company saves teaches it,** in two parts:
   - **3a, its spellings learned (Done, #400):**
     - a table of the company's spellings, behind row-level security:
       each word of a name in Arabic beside its English, where it was
       saved (employees' names, clients' names, their owners' names, or
       the company's), and how many names use it;
     - a name is learned once it's saved in both languages, word by
       word: each side split into the words of Nizmo's list, a
       business's words for what it is and does left out, and the two
       paired in order where they have as many. A name of up to three
       words that doesn't pair word by word is learned whole;
     - worked out again from the names themselves whenever one is
       added, changed or deleted, so how many use each is always what's
       saved, and a save that couldn't be learned is caught up by the
       next. Learning never stops a name from being saved;
     - a deleted employee's name isn't counted, and deleting someone
       takes their names in Arabic with them, as it does their English
       ones. From #398 they stayed; production had no one deleted
       since, so there's nothing to clear.
   - **3b, read by the forms (Done, #401):**
     - a name's suggestion with the company's spellings first, the most
       used first, each with how many names use it, and under each word
       its other spellings: the company's, then the usual one;
     - a spelling the company learned whole, of several words, read as
       one, as a name of Nizmo's list is;
     - asked of the server (`GET /api/names/suggest`) by whoever may use
       a form that takes a name: employees' names and the company's by
       anyone in the company, as one's own profile takes a name;
       clients' names and their owners' by whoever may add or edit a
       client. The Super Admin's are the company in view's;
     - no screen asks for it until step 4's forms, and the screen test
       (`lib/screen-asks.test.ts`) lists the call with them.
4. **Employees' names,** in three parts:
   - **4a, the name in two languages on Add employee (Done, #402):**
     - the group of two fields, "In English" and "In Arabic", as a
       building block (`NameFields`, DESIGN.md §5.3): the page's
       language first, on the start side, and one under the other on a
       phone;
     - typed in one, the other offers its suggestion a moment after the
       last key, asked of the server (step 3b): a button to use it, with
       how many names here use it, or "The usual spelling", beside it,
       and a guessed word underlined with dots and said under it.
       Focused, the empty one opens its spellings, picked with the keys
       or a click. Nothing goes in a field until it's used, picked or
       typed;
     - on Add employee, both needed for anyone new, each in its own
       letters, checked by the page and by the server
       (`POST /api/users`). One left empty beside a typed name asks for
       it or the suggestion, and one longer than the limit, as a
       suggestion used may be, asks for it shorter. An edit takes the
       names as before, until step 4b;
     - the screen test follows a building block that asks the server
       itself, and lists the call on Add employee, open to anyone in
       the company;
   - **4b, an employee's page and one's own profile (Done, #403):**
     - the two fields wherever a name is saved straight away: on an
       employee's page, for whoever may edit it, and on one's own
       profile where the name isn't asked for (an Admin's);
     - a name missing a language, as those saved before #402 may be, is
       asked for on its next edit: the note at the top of the form says
       so, and the form isn't saved until it's added. A name written in
       Arabic in its English column shows in the Arabic field, with the
       English empty;
     - the server takes a name's English only in English letters and
       with its Arabic, sent with it or kept, and its Arabic alone may be
       added. An edit that sends no name, such as a status's, leaves them
       as they are. A name sent in Arabic as its English, as a form that
       asked for one name only once did (#398), is refused now that
       every form that saves a name sends both;
     - one's own name on an employee's or a team leader's footing stays
       a request until 4c, which brings the two fields to it;
   - **4c, a request to change one's own name (Done, #404):**
     - the two fields on one's own profile on an employee's or a team
       leader's footing too, where a change to the name is asked for:
       changed, both are needed, each in its own letters, and the
       request carries both;
     - the rest of their profile is saved as before while their name
       misses a language, with no note: it's asked for when they change
       their name, and whoever may edit their page may add it there
       (4b). The owner chose this on 2026-11-24: every employee and team
       leader in production had no Arabic yet, and each would otherwise
       have had to ask for it before saving anything else;
     - the request keeps each name in both languages, and the ones it's
       from: four columns added, empty for a request asked before;
     - the server takes a request only with both, each in its own
       letters, from one character to a person's name's limit, as every
       name field takes it (it asked for two at least before), and
       refuses one that changes neither;
     - approved, the name is saved in both languages, and the company
       learns it. A request asked before is approved as #398 did;
     - on the Requests page, a name change's details show the names
       it's from and for in both languages, and its search finds either.
5. **Employees' names in the page's language** on the Employees page (Done, #405),
   with the ones still missing a language, and its search finding
   either:
   - each name in the page's language, or the one it has, a team
     leader's too, and sorted so: on an Arabic page the names with Arabic
     first, then the rest in English;
   - for whoever may edit people, as they're the ones asked: the note
     above the filter bar saying how many names have only one language,
     over everyone the list is for, and the Names select listing them
     with a Missing column of neutral badges, as the names canvas draws
     them;
   - which names are missing a language is read by the database
     (`lib/names/missing.ts`), with the Arabic letters `lib/names.ts`
     reads, as a Prisma filter can't read letters;
   - the note is a building block (`ListNote`), for the Clients page in
     step 6.
6. **Clients' names (Done, #406, #407):**
   - **6a. In the client's form (Done, #406),** the dialog on the Clients page
     that adds a client or edits one:
     - its name and its owner's, each in English and in Arabic, with the
       suggestion: a business's for its own name, with its business
       words, and a person's for its owner's;
     - each up to its limit: 100 characters for its name, as before, and
       60 for its owner's;
     - both needed for a new client, and on an edit for a name saved
       before in one language, which the note at the top of the form
       names: the client's name, its owner's, or both;
     - the server takes a new client only with both, each in its own
       letters, and an edited name's English only in English letters with
       its Arabic sent or kept, as an employee's (#403). What it refuses
       is said under its field;
     - as built: the form's rules are in `lib/client-form.ts`, and its
       mistakes name which name they're of ("Enter the owner name in
       Arabic, or use the suggestion."). Create and Save are ready once
       each name has one language and the phone number is typed, as they
       were once each was typed; what's still missing is said under its
       field on saving, the first focused. The server asks each name as
       a name change's request does (`nameIn`, #404).
   - **6b. On the Clients page (Done, #407):** the names in the page's language, with
     the ones still missing a language (the note and the Names select, as
     the Employees page has them), and its search finding either:
     - each client's name and its owner's in the page's language, or the
       one it has, and who added it too; on an Arabic page, the clients
       with an Arabic name first, alphabetically in Arabic, then the rest
       as before;
     - for whoever may edit clients: the note counting the clients in use
       with a name in one language only, and the Names select listing
       them with a Missing column of neutral badges (a line of each card
       on a phone). An archived client can't be edited until it's
       restored, so it isn't counted;
     - read from the list the page already has, as its search is: no new
       query.
7. **The company's name:** Company settings and the Super Admin's
   company forms, the note above its fields, and the name in the page's
   language wherever it's shown. Only the Super Admin changes a company's
   name, as today: the owner chose on 2026-11-24 that an Admin's Company
   settings says when the company's name is in one language only, and
   that Nizmo's team adds the other.
   - **7a. Its name in two languages (Done, #408):**
     - the Super Admin's Add company and Edit company dialog: the name in
       English and in Arabic, a business's, with its business words, up
       to 50 characters; the username code still follows the English;
     - both needed for a new company, and on an edit for a name saved
       before in one language, with the note at the top of the dialog;
     - the server takes a new company only with both, each in its own
       letters, and an edited name's English only in English letters
       with its Arabic sent or kept, as a client's (#406). Each takes 2
       characters at least, as the name has until now, which its username
       code is suggested from;
     - an Admin's Company settings: a note above its tabs while the
       company's name is in one language only.
   - **7b. Shown in the page's language, to its people and its clients
     (Done, #409):** the company's name in the page's language, or in the one
     it has while it has only one, wherever its own people and its
     clients see it:
     - the side bar, the phone's top bar and the account menu ("Admin at
       …"), for its people and for the Super Admin previewing one of its
       roles;
     - the side bar's look on its Company settings (its logo card);
     - the client's area's top bar;
     - the documents it issues: a payslip, a settlement, a client's
       statement and a tax position statement, read and printed;
     - the session keeps the name in both languages, and catches it up
       on its minute's check as it does the company's logo, so a name
       Nizmo's team completes or changes shows without signing in again.
       Until now it was read only at sign-in. The side bar and the account
       menu read it from the live session, which the browser reads again
       every 5 minutes, so it shows as the app moves between pages too
       (from #409's Codex review).
     The person's own name beside it in the account menu, and a client's,
     come with the other screens (step 8).
   - **7c. Shown in the page's language, to the Super Admin,** in two
     parts:
     - **7c-1. Its own screens for companies (Done, #410):**
       - the company switcher: each company in the page's language, its
         tile's initials too, found by either language, and on an Arabic
         page the ones with an Arabic name first, in Arabic order, as the
         Clients page lists clients (#407);
       - the side bar's name and mark while looking at one company, from
         the company the page is drawn for, as its logo is, and not from
         the address, which names it in English;
       - the Companies page: each company's name in its table and cards,
         its menu, what's said once it's saved, banned or deleted, and
         the delete question; its search finding either language, and
         Sort by name in the page's language;
       - a company's own pages, its settings and its payments: their
         heading;
       - the preview note ("Previewing … at …").
       The address keeps naming the company in view by its English name,
       as now: it's how a link names it.
     - **7c-2. The company columns and selects of the other screens (Done,
       #411):**
       All users, the audit log, check-ins, clients, places, records, the
       client pickers' company beside each client, Add employee's company,
       Copy roles, role change requests, access reviews and template
       offers:
       - each company in the page's language, the company selects in the
         page's order (as the switcher, #410);
       - All users' search finds a company by either language, as the
         Companies page's does.
8. **The other screens show names in the page's language,** by area:
   tasks, obligations, records, attendance, requests, payroll, the
   client's area, and notifications and messages written from then on.
   As many PRs as it takes, each listing its screens. Each name is in the
   page's language, or in the one it has while it has only one, and a
   list of names to pick from is in the page's order: on an Arabic page,
   the ones with an Arabic name first, in Arabic order, then the rest as
   before, as the Clients page lists clients (#407).
   - **8a. The shared pickers and filters (Done, #412):** the building blocks
     the areas share, so that each area's PR has only its own screens:
     - the people a task or an obligation is for: the assignee checklist
       on New task, its bulk upload's rows and a task's Transfer, and on
       New obligation and an obligation's Edit. Each person in the page's
       language, found by either language, in the page's order; on New
       task and New obligation still grouped by role first;
     - the employee filter of the tasks, obligations, costs and requests
       lists: each person in the page's language, in the page's order;
     - the client filter of the tasks and costs lists, and the client
       beside each place in their place filter;
     - the client pickers: on New task and a task's Edit details, and on
       the places' filter, Add place and the charges' filter: each client
       in the page's language, in the page's order.
   - **8b. The tasks screens (Done, #413):**
     - the tasks list: each task's assignees, or who assigned it on one's
       own list, and the client in the line under its title, with its
       location's client;
     - a task's page: its assignees, who assigned it, its client and its
       location's client, and the note when someone it's for was deleted;
     - its sections and dialogs: Edit details' assignees and location,
       Transfer's lines on the money held for it, the costs' settlements,
       and the penalty's person.
   - **8c. The bulk upload's template and file (Done, #414):**
     - the template, in the language it's downloaded in: its people
       ("Name (username)") and its clients, each in that language, or the
       one they have, in that language's order, and each location's
       client in that language;
     - a file's client found by its English or its Arabic name, any case,
       so a file filled in from either template reads the same. Its people
       are found by username, and its locations by the template's own list,
       as before.
   - **8d. Obligations (Done, #415):**
     - the obligations list: who each obligation is for;
     - an obligation's page: who it's for, who assigned it, and the note
       when someone it's for was deleted.
   - **8e. Records and a client's page (Done, #416):**
     - the records list, its table and its cards, and a record's details:
       its client, and who added it and last edited it;
     - Add record's client picker on the Records page: each client in the
       page's language, in the page's order. The clients it lists at once
       are the first in that order (an Arabic page's by their Arabic), and
       its search finds the rest by either language;
     - the records search finding a record by its client's Arabic name too;
     - a client's own page: its name in the heading, whichever part of it
       the person may see (its details, its records or its charges), and
       its owner's name in its details.
   - **8f. The payslip, the settlement and the client's statement (Done, #417):**
     - the payslip and the settlement: whom each is issued to, and the
       settlement's page under its title;
     - the client's statement (the charges' one): the client and its
       owner on the sheet, the client in the line above the receipts,
       and the client in the page's heading and its back link.
   - **8g. The responsible accountant and the tax statement (Done, #418):**
     - the responsible accountant, wherever it's named: a client's Tax
       position on its page, with its picker's people in the page's
       order; the client's area's home and its Contact on WhatsApp; and
       the tax statement's sheet, in both its copies;
     - the tax statement's client, on the sheet and in the page's title,
       which names the PDF, in the client's page's copy. The client's
       area's copy names the client as the area's frame does, from the
       session, which the client's area's step changes.
   - **8h. Attendance's days and punches (Done, #419):**
     - the Person select that Days and Punches share, in the page's
       order;
     - whose each day and each punch is, in their tables, their cards
       and the Withdraw dialog. A punch with a number nobody has still
       says its number;
     - Add punch's people, from Punches or from a missing punch on
       Exceptions;
     - the people list, the days and the punches give each name in
       Arabic too. A shared `Person` type and `personChoices`, in the
       attendance folder's `people.ts`, are for the other tabs.
     Flagged punches are the Requests page's, with requests.
   - **8i. Attendance's exceptions, requests and face tabs (Done, #420):**
     - Exceptions: whose each exception and decision is, in every kind's
       table and cards and in the dialogs that ask why, and a day's late
       arrivals and early leaves in the page's order;
     - Requests: Approve overtime ahead's people, in the page's order;
     - Face: the photos waiting and the review dialog's title, whom it's
       asked of (in the page's order, each box named), the Re-verify
       question, and the overdue re-verifications.
     Add punch from a missing scan already named its people (8h). The
     notice telling reviewers a new photo waits is a name written at the
     time, with the last step.
   - **8j. Attendance's numbers and work locations (Done, #421):** whose
     each terminal number is on the Numbers tab, its person pickers (for a
     waiting number and a new one) in the page's order, and the dialog
     that removes one; and the people a work location is for, in its row
     and in its Choose people picker, in the page's order. The Import tab
     names no one: its report lists the numbers nobody has.
   - **8k. The work calendar and the policy preview (Done, #422):** who
     works which schedule, in the page's order, and withdrawing someone's
     planned move, in Company settings' Attendance tab; Move people's
     people, in the page's order; and the people a policy change would
     move, in the policy preview. The calendar and the preview give each
     name in Arabic too.
   - **8l. Requests (Done, #424):** whose each request is on the Requests
     page, on Waiting and Done (where the old history link lands), every
     kind's, the registered check-in phones and flagged punches among
     them: in its table, its cards and the request's details, in the
     buttons that decide it, and in the questions and dialogs that name
     them; and the person a role request is for. The feed gives each
     name in Arabic too. Who decided a role request is a name written at
     the time, with the last step.
   - **8m. Payroll and the Costs page's lists (Done, #459):**
     - the Payroll page: each person's row and what's named for it (their
       lines, their payslip, leaving them out), what changed since the
       last month, who still has days to decide, who couldn't be worked
       out, the attendance days to settle, the days attendance changed
       after payroll was approved, the debts and writing one off, and
       whose payslips a send skipped or couldn't send;
     - the Costs page: Employee costs' person on each row, and the names
       of a cost shared by several; Charged to clients' client on each
       row, and the question that names it; Custody's holder on each row,
       their history's heading, the client a part is held for, the
       dialogs that name them, and the clients money may be given for,
       in the page's order;
     - the server sends each name it joins in Arabic too (`nameAr`), and
       the page shows the one in its language (`nameIn`), or the one
       there is. What it writes down, in an email, a run kept or the
       audit log, is as before.
   - **8n. What a client's people are sent (Done, #640):** the client's
     area's own pages name the company, the client and the accountant in the
     page's language already (the client portal's round 2, #584). What was
     left around it:
     - the invitation's email: the office, the client and whoever sent it
       in the email's language, the office's name it's from and the name a
       reply goes to too;
     - the page the invitation opens: the office and the client;
     - Add person on a client's page: the client.
     One of a client's people is kept by one name, as it was typed, so
     theirs is the same in both languages. The email that a client's tax
     position was updated still names everyone in English: it's the tax
     portal's, left alone while that's worked on.
   - **8o. One's own name (Done, #641):** the account button and its menu,
     the name written over a face photo while it's looked at, and "For me" in
     Add expense, in the page's language:
     - the session keeps a person's names in both languages, at sign-in and
       on its minute's check, as it does the company's (7b), so a name
       corrected or completed by whoever may edit it shows without signing in
       again;
     - once one's own name is saved, the session reads it from the account.
       It was taken from the browser, and it's what others are told did
       something;
     - a Super Admin has one name, as before.
   - **8p. People's names in notifications (Done, #642):** the sentence was
     in the reader's language already, and whoever it names was in English:
     - a notice keeps the name in both languages, as it was when it was
       sent, and the bell and the phone's notice each show the reader's;
     - in every one that names a person: whoever asked for a day off, a
       salary advance, an attendance request, more time, a task or anything
       else; sent an expense, a photo of their face or a part of a task;
       handed in, updated or commented on work; whose acting role ended; a
       new team leader, and who joined or left a team; and one's own new
       name;
     - one already sent keeps the name it was written with;
     - nothing on a phone's locked screen changes: it names nobody (§7.76).
   - **8q. Clients' and companies' names in notifications (Done, #643):** as
     people's are (8p), in the ones sent from now on:
     - the client, in a record's expiry and its reminder, and in a recurring
       fee stopped as its client was archived;
     - the company, in what the Super Admin is told: its subscription, and a
       fingerprint terminal gone silent. In Arabic these put it between
       guillemets, not after the word for a company, which an Arabic name
       often starts with;
     - the manager report's email is addressed to its reader by their name in
       its language, which its text said already.
     The tax portal's own notices still name the client and the company in
     English: they're left alone while the tax portal is worked on.
   - **8r. Who last changed a status (Done, #644):** "By …" beside a
     decided task's or obligation's status, on both lists and on each one's
     page, in the page's language, from the next decision on:
     - it's kept as one text, with no person beside it to read an Arabic name
       from, so whoever decides is written there in both languages, the
       Arabic on a line of its own. Nothing in the database changes;
     - one decided before keeps the one name it was written with;
     - a Super Admin has one name, as before.
   - **8s. Who wrote, paid or passed something on (Done, #645):** in the
     page's language, by the Arabic name they have now, as a cost's author on
     a task's page is already, what was written before included:
     - on a task's page: who wrote each note, checked in at a location, and
       made the last edit. An edit's no longer starts with their role's code;
     - Charged to clients: who paid each cost;
     - custody's history: whom an amount passed to or came from. It's kept by
       name alone, so the Arabic is found by that name, where only one person
       of the company has it;
     - the two messages a client's people are given: who changed each.
     A location keeps no author on any page. Who uploaded a client's tax file
     is the tax portal's, left as it is.
   - **8t. The staff screens left (Done, #646):** found when these last
     steps started, still in English on an Arabic page:
     - the team leaders to pick from in Add employee, on a person's profile
       and where a team is handed over, with who's in the team, in the page's
       order;
     - a person's profile: their own name at its top, their leader, their
       company, and the clients they answer for;
     - a person's history, and Add bonus and Add deduction;
     - Usernames, on the page and in its file, found by a name in either
       language;
     - a location's client on Locations, found in either language too;
     - the Super Admin's Who can, All users, Audit log and Check-ins.
     Left out, each with one name or a record as it was written: Super Admins
     and a client's people, who have one name; an audit entry's own details;
     the payroll file and the emails to staff, written in English; and the
     tax portal, left alone while it's worked on: its email, its notices, and
     its upload.

## 4. A development database (Done)

- **Today:** a preview build runs its migrations on the production
  database, so a change being tried touches the real one.
- **Proposed:**
  - a second Supabase project for previews and development;
  - Vercel's preview environment points to it, and production is migrated
    only from `main`;
  - its keys live in Vercel and GitHub's secrets only, as every key does;
  - done before §2 and §3, which both add migrations.
- **Decided (2026-11-22):**
  - the second project is on Supabase's free plan;
  - it starts empty, with made-up data, so no real name or figure leaves
    production.
- **On the free plan:** a project that isn't used for a week is paused,
  and a preview waits for it to be woken; it holds up to 500 MB, plenty
  for made-up data.
- **What's there today** (looked at on 2026-11-22, reading only):
  - the Supabase organisation is on the free plan, with one project
    active, Nizmo's, and two paused ("maktab drill" and "shsd website").
    The free plan allows two active, so there's room for one more;
  - Vercel has 16 database settings, each one value shared by
    production, previews and development. The app reads 7 of them:
    `POSTGRES_PRISMA_URL`, `POSTGRES_URL_NON_POOLING`,
    `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
    `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET` and
    `DATABASE_URL`, where it's set;
  - every build runs `prisma migrate deploy` before it builds, so a
    preview migrates whichever database its settings name;
  - files go to Storage's `app-assets` bucket, and live updates sign
    their tokens with the project's JWT secret, so a preview pointed at
    the new project needs both there too.
- **Built in steps,** each confirmed by the owner before it touches
  anything outside the repo:
  1. **The project:** "nizmo dev", as the owner named it, on the free
     plan, in the same organisation and region as production
     (`eu-west-1`), made from here. **Done on 2026-11-22**, for $0.
  2. **Its storage and secret:** the `app-assets` bucket made on it, and
     whether it still has a legacy JWT secret checked. If it hasn't, live
     updates don't work on previews until they're signed another way,
     which is its own decision. **Done on 2026-11-22:** the bucket is
     public with no limits, as production's is, and the project has its
     legacy keys (HS256), so live updates can sign as they do now.
  3. **Vercel's settings, by the owner,** with a guide: each setting the
     app reads kept for production alone, and a value for previews and
     development added from the new project. Its keys go from Supabase's
     page to Vercel's and nowhere else, never through the chat or the
     repo. **Done on 2026-11-22:** production's 16 settings are kept for
     production alone (its store's allowed environments), and "nizmo
     dev" is connected to previews from Vercel's Storage Integrations:
     the same 16 names, no prefix, no Supabase preview branches, each
     marked sensitive. Not to development: Vercel can't mark those
     sensitive, and Nizmo run on a computer uses its own local database.
     Development can be added later, unmarked.
  4. **The first preview:** a PR's preview migrates the new project, and
     the made-up data goes in after. **The owner's sign-in
     (2026-11-22):** the protected Super Admin is copied from
     production, its email, names and password, as the owner asked; its
     email stays checked, and it has no two-step code, since previews
     don't have production's key for those codes or a way to send email.
     Everything else is made up. **Done on 2026-11-22:** #363's preview
     (cc71ac6) applied all 122 migrations to it, with no errors. The
     made-up data went in after: one company, with two Admins, an
     employee, two clients with tax claims, and its attendance rules.
     Their passwords are known to no one; the Super Admin resets one to
     sign in as them.
  5. **Checked:** the preview works against it, and production's
     database got nothing from it. **Done on 2026-11-22:** the owner
     signed in on the preview, and the sign-in is in "nizmo dev"'s
     audit log. Production's database has had no migration since
     #362's deploy.
- **Names (the owner, 2026-11-22):** the new project is "nizmo dev".
  Renaming production's Supabase project ("maktab project") and the
  Vercel project to Nizmo changes only their labels; their addresses and
  keys stay. The GitHub repository keeps its name for now: the Super
  Admin's backup and restore buttons call it by name.
- **The rest of the renaming (decided 2026-11-22):** the owner chose all
  three:
  1. **The Vercel project** becomes "nizmo", made from here. Only
     Vercel's own addresses change (`maktab-project-…vercel.app` to
     `nizmo-…vercel.app`); nizmo.vercel.app, which the app, the mobile
     app and the terminals use, stays.
  2. **The GitHub repository** becomes "nizmo", renamed by the owner.
     GitHub forwards the old name's links and API calls, so nothing
     stops; then one PR names it anew where the code does: the Super
     Admin's backup and restore buttons, the payroll-clearing script and
     the README.
  3. **New backups are named `nizmo_…`,** in the same PR. Older
     `maktab_…` backups still restore: the restore takes the newest by
     how a name ends, and the clean-up goes by age.
- **Previews hold no production secret (2026-11-22):** `CRON_SECRET` is
  for production alone, since only production runs the scheduled jobs,
  and the Development copies of it and of `NEXTAUTH_SECRET`, which
  nothing used, are deleted.
- **"maktab drill":** the paused project the restore drill writes into
  (`DRILL_DATABASE_URL`), holding a restored copy of real data from
  17 September 2026. Nothing ran on it by itself: only a restore run by
  hand with the target "drill". **Deleted by the owner on 2026-11-22,**
  with `DRILL_DATABASE_URL` and the unused MongoDB store. A drill run
  now stops before touching anything; the next one needs a fresh free
  project and the secret set again. The payroll-clearing script's check
  still finds the drill that passed on 17 September.
- **"nizmo dev" in Vercel:** its store is named `nizmo-dev`, since Vercel
  allows no spaces, and the Supabase project followed.
- **IDs that can't change:** HERE's project ID (`maktab-project`) and
  Google Cloud's (`maktab-backups`) keep the old name, as those services
  never let an ID change; their names say Nizmo. So does
  `maktab-project-zeta.vercel.app`, kept on purpose: it forwards to
  nizmo.vercel.app, for any old link or device still using it.
- **To know:** a free project is paused after a week without use; a
  preview built then fails at its migrations until it's woken, from
  Supabase's page or from here.
- **Also to know:** saving the production store's settings in Vercel can
  make Supabase restart production's database. On 2026-11-22 a save at
  10:25:13 UTC was followed six seconds later by a restart, and the app
  couldn't reach its database for about 90 seconds; no data was lost.
  Those settings are best changed at a quiet time.
- **Kept apart (2026-11-22):** previews and production shared
  `NEXTAUTH_SECRET`, so a session made on a preview was one production
  accepted until its next check, a minute at most, and the owner's copy
  had their production ID and no two-step code. Now previews have their
  own `NEXTAUTH_SECRET`, the copy in "nizmo dev" has its own ID, and
  previews are behind Vercel Authentication (Standard Protection), so
  only the Vercel team opens them; nizmo.vercel.app stays open.

## 5. Rules between permissions (Done)

The owner asked on 2026-11-22 for rules when the Super Admin makes a role
or changes one: some permissions can't be given without others first.
Approved as recommended the same day.

- **Today:** a permission can imply another (`implies` in
  `lib/permissions/catalogue.ts`). Ticking it ticks the other at the same
  scope, and the other can't be unticked while it's needed. Nearly all of
  them stay inside one area, and the Super Admin isn't told why one was
  ticked.
- **Found missing (22 November):**
  - adding or reassigning an obligation or a task needs the person
    picker, which asks for the employee list (`employees.view`): without
    it, nobody can be picked;
  - the places in a file of tasks need `locations.view`;
  - a company-wide permission whose picker is held for a team offers the
    team only;
  - the person filter on four lists, fixed in #368 (`UI_PLAN.md`).

### 5.1 The rules

They work together, each for a different case.

1. **Another area's: ticked first.** A permission that can't work without
   one from another area stays greyed in the role editor, with "Needs
   *See locations* first", until that one is ticked. The server refuses
   to save a role that breaks it, naming what's missing. Nothing is
   ticked for the Super Admin: across areas, that would give access
   nobody chose. Example: "Create tasks" needs "See locations" first.
2. **Its own area's: ticked for you, and says why.** As today, with a
   note on the row: "Added because *Approve obligations* needs it".
   Unticking it asks "*Approve obligations* needs it. Remove both?"
   As built in #374:
   - The row isn't greyed any more. Unticking it asks, in a
     confirmation over the role editor: "Remove *See obligations*?",
     then who needs it, then Cancel and "Remove both", or "Remove all"
     where more than one needs it.
   - What it removes is everything ticked that needs it, all the way
     down: unticking See salaries takes See payroll and Prepare payroll
     with it, as See payroll would only bring it back.
   - The same for one another area's permission needs (rule 1): its
     note stays "Needed by *Create tasks*", as the Super Admin ticked it,
     and unticking it asks the same.
   - Nothing is asked for a row nothing needs, and the server is
     unchanged: it still adds what's implied, as it always has.
3. **Works with less: a warning on saving.** A permission that works
   without another, but with less, is saved once the Super Admin confirms
   a warning naming what's missing, as the separation-of-duties pairs are
   (`ROLES_PLAN.md` §6.11). Example: "Create tasks" without "See
   clients" saves with "Create tasks without See clients: no client can
   be picked for a task." As built in #373:
   - The role editor lists, under the matrix, each one the role holds,
     in the Waiting on someone colour a warning takes (`DESIGN.md` §2.3).
   - One that a save newly brings needs "I understand, keep it this way"
     ticked. The server refuses it otherwise, as it does an
     unacknowledged pair, and records the decision. One the role or
     template held before isn't asked again.
   - Held or not: how wide it's held doesn't count here, as scope is for
     rules 1 and 2. A permission another held one brings with it carries
     none, as for rule 1: "See salaries", brought by "See payroll", warns
     of nothing.
   - Applying a template and copying a company's roles don't ask again,
     as for the pairs: it was decided when the template or role was saved.
4. **Roles already saved: marked, and fixed by hand.** A role that breaks
   rule 1 says what's missing ("Can't place a task file's tasks: needs
   *See locations*"), with a button that adds it once the Super Admin
   confirms; the Super Admin's roles list shows which roles need it.
   Nothing widens anyone's access on its own. As built in #375:
   - The company's roles, and the role templates, mark each that breaks
     rule 1 with a "Needs a permission" badge in the Problem colour, and
     a line for each need: "Create tasks needs *See locations* first".
   - In the role editor, the row, ticked and in red since #372, has a
     button beside its note, "Add *See locations*", which ticks it, at
     the narrowest scope that's wide enough. It changes the form only:
     Save, with what it reaches, is the Super Admin's confirmation, and
     nothing is written until then.
5. **People pickers: names only.** The four pickers that hand work to
   someone (Add obligation, reassigning one, Create task, and
   reassigning or transferring a task) ask a list of their own instead of
   the employee list:
   - asked only by whoever holds that action's permission;
   - names only: no phone, email, status or profile;
   - the people that permission may hand work to: held for a team, the
     team, without the company's Admins; held for the company, the
     company; never another company's people or a deleted account.
   - The server's check on saving (`checkAssignees`) stays the lock, and
     a test holds the list and the check to the same people. So these
     need no "See employees", as Attendance's picker already doesn't
     (`/api/attendance/people`).
   - **Transferring a task** had a check of its own: held for a team, it
     went to anyone but the company's Admins. It now goes to the team, as
     creating and reassigning do, through the same check (decided
     2026-11-22).
   - **A deleted account** isn't offered, and the check on saving refuses
     handing work to one. Someone deleted who is already on the work
     stays until it's reassigned, as now.

- **Scope:** a needed permission is held at least as wide as what needs
  it, in rules 1 and 2. A company-wide one needs a company-wide one.
- **Everywhere a role is written:** making or editing a role, a template,
  applying a template to roles, an Admin asking for a role, and the grant
  for companies already there (§2).
- **Kept true:** each need is written in the catalogue: `implies` for its
  own area's, a `requires` list for another area's, and a list of the
  softer ones for rule 3. A test reads what each screen asks the server
  for against the permission that opens it and that permission's needs,
  so a screen that quietly needs another permission fails in CI. As
  built from #376 (`lib/screen-asks.test.ts`), a table checked against
  the code:
  - For each screen, every call it makes, a method and a path, found in
    the page and the components it uses, is in the table, and nothing
    else: a new call, or a new method at a path already there, fails
    until it's written down.
  - Each call is one of: **needed** whenever the screen is open, naming
    the permissions its route answers; asked only **when** the viewer
    holds one, quoting the code that decides it, in the screen or, where
    the server gives a button what it needs only for its holders, in the
    server; open to **anyone** in the company; or the **Super Admin's**
    only, such as the company picker, with its code quoted too. That
    method's handler, or a service it names, names each permission the
    table gives it, and each quoted gate is in the code, naming its
    permission. Since #387, a call can also be **not here**: in a
    component the screen uses, but never sent from this screen, with the
    code that shows why quoted, as the location form's editing is from a
    task's place picker, which only adds. Since #389, a call built from a
    table of paths in the same file is read where the table is used, so
    Requests' decisions and withdrawals are checked, and the table's
    entries aren't taken for calls. Since #391, a call's method is read
    from the call its path is given to, whether fetch, a helper such as
    attendance's `send`, or one a screen writes, such as its `act`, and
    from `method: …` or `json('POST', …)` after the path, so a write sent
    through a helper isn't taken for a read. Since #392, a call not made
    here because the screen imports only part of a file is checked both
    ways: the import quoted is in the code, and no file of the screen
    takes anything else from that file, so a second import of it can't
    leave real calls marked as not made. Since #393, the test also
    follows a `lib` file that sends through a sender the screen gives it
    (`post: Post`, as `lib/mobile` does for check-in), and reads each call
    through that sender as POST, as the screen's senders send JSON by
    POST; other `lib` files aren't followed, as tables of paths such as
    `lib/features/routes.ts` aren't calls. Since #394, a path a function
    builds, in the screen's files or a file they import, such as
    `assigneesUrl(…)` from `lib/assignees-url.ts`, is read where it's
    used, with the method of the call it's given to, not where it's
    built; and a method given as an argument of its own, as the attendance
    calendar's helper takes it (`send(path, 'DELETE', …)`), is read too.
    Since #395, a function handed to a component as a prop that builds a
    path, `saveUrl={(kind, language) => companyMessageApi(…)}`, is read by
    the prop's name where the component calls it, as the message editor
    saves with `fetch(saveUrl(…), { method: 'PUT' })`.
  - A needed call is met by each permission that opens the screen:
    itself, one it brings (`implies`), or one it needs first
    (`requires`). Anything else fails, naming the screen and the call.
    A screen anyone in the company opens, showing each person what they
    may see, such as Tasks, has no needed call (#387): each is asked
    only of whoever holds its permission.
  - Every page is in the table, waiting for it, or outside it (the
    Super Admin's own pages, and one's own). The table comes in parts:
    first the screens the remaining splits change, so each split keeps
    its rows; the rest after. Since #395 none waits: every page is in
    the table or outside it, and a new page fails until it's one or the
    other.

### 5.2 Order

Each a PR of its own, before the rest of §2's splits, so that each split
from then on names its needs, and before the grant for companies already
there:

1. **The list of needs** (Done, #369): every permission's needs, found
   by reading what each screen asks the server for against the routes'
   permissions, written here as a table for the owner to approve. No
   code.
2. **The names-only list for pickers** (Done, #371) (rule 5), and the
   four pickers on it.
3. **The rules in the role editor and on the server** (Done) (rules 1
   to 3), one PR each: rule 1 first (#372), as it's the one that refuses
   a save; then rule 3's warning (#373); then rule 2's notes (#374).
4. **Roles already saved** (Done) (rule 4, #375), after a read-only
   count of the roles in production that break a rule. Counted on
   2026-11-22, before #372: of the 3 roles in production, none breaks
   rule 1, and there are no templates. Built as #375.
5. **The screen test** (Done, #395) ("Kept true" above), decided by the owner on
   2026-11-23 to come before the splits. In parts: #376 for the screens
   the remaining splits change (locations, saved lists, costs, clients,
   employees and payroll); then the splits, each keeping its rows; then
   the rest, about 220 calls on 29 screens, in parts by area: the task
   screens (#387); obligations, records and documents (#388); Requests
   (#389); the people screens (#390); attendance (#391); check-in
   (#393); then paths a function builds, which the test couldn't see,
   found missing on five screens already in the table (#394); and
   settings with the home page (#395), the last. A page that only sends
   you on to another is outside the table. Before check-in, #392 moves the helper that 15
   files borrowed from the Super Admin's roles card, for a refusal's
   words, into a file of its own, so Roles and access no longer reaches
   the card's calls.

The two screens found to fix in §5.3 go in one PR of their own, as #368
did, after the list is approved and before step 2: #370.

### 5.3 The list of needs (Decided, 2026-11-22)

Found by reading what each screen asks the server for, against the
permission that opens it, and where each permission's buttons are.
Approved by the owner as written on 2026-11-22.

**How a need is worked out:**
- **Where it's used:** a permission needs what lets its holder reach the
  screen it acts on, and what that screen asks the server for.
- **Brought with another:** a permission that another one brings with it
  carries no needs of its own. "See debts", brought by "Waive debts",
  doesn't need "See employees", as waiving happens on Payroll.
- **Already brought today:** a permission already brought from another
  area keeps being brought, as it shows nothing the first doesn't. "See
  payroll" brings "See salaries", "See tax positions" brings "See
  clients", "Manage client accounts" brings "See clients", and "Set up
  fingerprint terminals" brings "See company settings". Rule 1 is for
  needs that would show more.

**Rule 1, another area's, ticked first:**

| Permission | Needs | Why |
|---|---|---|
| `tasks.create` | `locations.view` | A task needs a place, picked from the saved ones, and a file of tasks names its places |
| `salary.edit` | `employees.view` | Changed on an employee's profile, which only "See employees" opens |
| `dayoff.adjust_credit` | `employees.view` | The same |
| `salary_adjustments.manage` | `employees.view` | Added from the Employees list or an employee's history |
| `settlements.manage` | `employees.view` | On an employee's history only |
| `debts.view` | `employees.view` | On an employee's history only, unless brought by "Waive debts" |
| `costs.view` | `employees.view` | Somebody else's costs show on their history only |
| `requests.reset_points` | `employees.view` | On the Employees list only. Retired since (§7.72) |
| `debts.waive` | `payroll.view` | Waived on the Payroll page only |

Each held at least as wide: all of these are for the company.

**Rule 2, its own area's, ticked with a note:** every `implies` today,
unchanged (`lib/permissions/catalogue.ts`), such as any obligation
permission bringing "See obligations". None found missing.

**Rule 3, works with less, a warning on saving:**

| Permission | Without | It works, but |
|---|---|---|
| `tasks.create` | `clients.view` | no client can be picked for a task |
| `obligations.create` | `clients.view` | no client can be picked for an obligation (§7.7, 7a) |
| `salary.view` | `employees.view` | salaries don't show on the Employees list or a profile, only where a page shows them without it, such as Attendance's days and exceptions |
| `settings.edit` | `salary.view` | the attendance policy's preview shows days, not money |

**Rule 5, the names-only list,** for four pickers, so none of them needs
"See employees":

| Permission | Picker |
|---|---|
| `obligations.create` | Add obligation |
| `obligations.edit` | Reassign an obligation |
| `tasks.create` | Create task |
| `tasks.transfer` | Transfer a task |

**Found along the way, to fix like #368, not rules:**
- **Suggested names:** listed at first, wrongly. The saved names a picker
  suggests, and the Tasks and Costs lists' title and cost-name filters,
  are for anyone in the company: `GET /api/lists` asks no permission, and
  nobody is refused (`lib/saved-lists.db.test.ts`). Nothing to fix.
- **An employee's history** asks for the person, their day off and their
  costs whatever the viewer holds: someone who may see salaries alone gets
  no name in the title and two tabs that say they didn't load. Each part is
  now asked for only when its route answers the viewer, and its tabs are
  those parts (`lib/history-parts.ts`, #370).
- **The history link** on the Employees list is offered by "See salaries"
  only, though its tabs are for day off, costs, debts and settlements too.
  It's now offered to who sees any of them on that person's history: a
  permission held for a team counts only for the people its holder leads,
  as the routes check; without See employees, or when looking them up
  fails other than by a refusal, who leads them isn't known, so the route
  decides (#370).

## 6. Status counts on All users (Done)

The owner asked, on 2026-11-23, for badges at the top of the Super Admin's
All users page, each saying how many people have one status. Approved the
same day as drawn in the All users: status badges canvas
(https://claude.ai/artifact/Hhwmkp6AxkidZz9uSAX9FU), and described in
`DESIGN.md` §5.5, Status counts.

- **Where:** All users, on the At work tab, between the tabs and the
  filter bar.
  - The Left tab has none: everyone on it has the same status.
  - A company's own Employees list has none, for now.
- **The badges:** Online, Offline, Suspended and Archived, in that order,
  each with its count, in its status's colours.
  - Each is there at 0 too, so the row doesn't move.
  - Inactive gets none. Nothing sets it, and checked read-only on the live
    database on 23 November, nobody has it: every person there is stored
    as active.
- **What they count:**
  - everyone at work in the company picked, or in every company, on every
    page of the list, counted by the server;
  - the search doesn't change them;
  - Online is whoever has a tab open now, as the list's badges say
    (`lib/presence.ts`); Offline is everyone else at work, apart from
    those suspended or archived.
- **Pressed:**
  - a badge shows only its status in the list, from its first page, with
    the company and the search as they are;
  - the address keeps it, as it keeps the tab, so a reload or a shared
    link shows the same;
  - a line under the row says so, such as "Showing online people only.",
    with Show everyone;
  - pressed again, it shows everyone.
- **Live:** as people come and go, Online and Offline change in place, as
  the list's badges do. When someone's tab goes quiet with nothing heard,
  the counts are fetched again with the list, when the first person
  counted online would stop counting (`REALTIME_PLAN.md`, part 6b).
  - With every company, the page hears each company the picker lists, not
    only those on the page shown, so a count changes for someone on
    another page too. It's the Check-ins page's way, with the same known
    limit: about 95 companies (`REALTIME_PLAN.md`, part 4c). There's one
    company on the live database today.
- **How it's built (#384):**
  - `GET /api/users` answers with `statusCounts` when asked for them, for
    the Super Admin only. They're counted over the same company and tab as
    the list, without its search or status: one count for each status,
    Online and Offline as the list's own status filter asks
    (`presenceWhere`).
  - Asked for counts, its `onlineRunsOutInMs` covers everyone counted
    online, not only the people on the page shown.
  - A pressed badge asks the list for its status with the `status` the
    route already takes: `ACTIVE`, `OFFLINE`, `SUSPENDED` or `ARCHIVED`.
  - The words: the badges' group, "People by status", and the line, in
    both languages.
- **Then** the grant for companies already there (§2), as #385.

## 7. The owner's points of 26 November (Decided)

The owner sent seven points on 2026-11-26, asked for them to be talked
through first, and answered two rounds the same day. This part holds
those answers, and payday and the attendance period, talked through on
27 November (§7.10), and clearer words on Exceptions (§7.11). One
question waits for the owner's own review, later (§7.9). The names (§3.1) are paused after step 8l
(#424) until these are done; payroll, with the costs and charges lists,
is next there.

The rating's look is drawn on the Task rating flow canvas
(https://claude.ai/artifact/QBRMH1KGp4NagBfHGbfcUp).

### 7.1 Old punches and the policy (Done, #425, merged on 26 November)

Checked read-only on the live database on 26 November:

- **Why the policy missed them:** the punches from 1 and 2 November on are
  saved and matched to their people. But each person's job starts, in
  Nizmo, on the day their account was made (20 to 22 November), and
  attendance builds days only inside a job. So 1 to 19 November have no
  days, and the policy never reached them. November's pay would count
  from 20 to 22 November.
- **The fix** is the contract start date (§7.2): setting each person's
  real date reworks their days from it, by itself.
- **How it works today:** each punch is matched to a person by their
  number on the device. Their days are worked out from their schedule and
  the policy whenever something changes from that date on (a punch, a
  request's decision, the policy, a schedule), and every night for this
  month and last month. Approving a month's payroll works it out a last
  time, then freezes it: later changes are listed as differences.
- **The owner's answers:**
  - the policy's 60 hours of permission a month is as meant;
  - the device number with a punch or two a day is someone not added
    yet.
- **Recalculate on the Payroll page (Decided):** a draft month gets
  Recalculate. It reworks that month's attendance, then its draft
  payroll. It's off once the month is approved. The button on
  Attendance's Days tab stays.

#### How it's built (step 2)

- **Where:** a draft month's header on the Payroll page has Recalculate
  this month, before Save draft, for whoever may save the draft
  (`payroll.prepare`), where the company has attendance.
- **What it does:** works out the month's attendance days again, from
  their punches, schedules, requests and the policy, as the Days tab's
  button does. Then the page reads the register again, which works out
  the draft payroll from those days. A saved draft stays as it was
  saved: what moved since shows under its own heading, and Save draft
  keeps the new figures.
- **When it's refused:** once the month's payroll is approved or paid,
  the button is gone, and the server refuses before working anything
  out, as the month's days stay as they were paid. A company without
  attendance is refused too. Each is said in a message.

### 7.2 The contract start date (Done, #425, merged on 26 November)

- **On Add employee:** the contract start date, today unless changed. It
  may be earlier, or later: someone who signs today and starts on
  1 December has no attendance and no pay before it.
- **What it sets:** the job's start (the hired event's date) and the
  starting salary's.
- **Changed later**, on the employee's page, with a permission of its
  own, change the contract start date (`employees.edit_contract_start`),
  and logged. Their days are worked out again from the
  earlier of the old and new dates, and a draft payroll follows. A date
  in a month whose payroll is approved is refused until that month is
  opened again.
- **Shown:** the contract start date on the employee's page and on one's
  own profile. The date the account was made is for the Super Admin
  only.
- **People already there** keep their account's date until theirs is set.

#### How it's built (step 1)

Checked read-only on the live database on 26 November: its 20 people have
one start each, their hiring, and nothing else recorded about their jobs;
each has a salary dated at that start, and two have one dated before it
too.

- **The permission:** `employees.edit_contract_start`, Change contract
  start dates. For the company, never one's own, marked as affecting pay.
  The built-in Admin role has it, and one migration gives it to each
  company's Admin role there is already.
- **On Add employee:** a date, the contract start date, today in the
  company's time zone unless changed, from a year back to a year ahead.
  Today is the server's, in the calendar of the company they're joining,
  and the date is sent only once it's changed (review on #425).
  The hiring and the starting salary are dated at the start of that day in
  the company's time zone, where they were dated at the moment the account
  was made. A date is refused where any month from it to this one has its
  payroll approved, as they'd be paid in each (review on #425).
- **Changing it:** on the person's profile, Change beside the date, for
  whoever holds the permission, opens a dialog with the date. The Super
  Admin alone changes an Admin's. It's refused:
  - in a month, between the old date and the new, whose payroll is
    approved;
  - later than a salary change or anything else recorded about their job
    after the start, which would leave it before the contract;
  - more than a year back or ahead, or the date it is already.
- **What moves:** their hiring's date, and their starting salary's when it
  is their first salary and dated the old start. Otherwise the salary
  history stays as it is, as the two dated before their start do. Logged,
  with the old and the new date. Their days are worked out again from the
  earlier of the two; a draft payroll is worked out each time it's opened.
  Where that fails, the nightly run finds the change by its log line, as
  the rows it moves keep when they were made, and rebuilds from the
  earlier date (review on #425).
- **Shown:** the contract start date among a person's details, to whoever
  sees their profile, and on one's own. When the account was made, for
  the Super Admin only, from when their hiring was recorded.

### 7.3 Owners (Done, #426 to #429, merged on 26 November)

- **An Owner switch** on an employee's page, set by the Super Admin or
  the company's Admin, and logged. Its own permission, Set owners, that
  the built-in Admin role has and other roles may be given (the owner's
  answer, 2026-11-26), confirmed with a code as other changes to pay are.
- **From when:** the month they're marked (the owner's answer,
  2026-11-26). That month's draft payroll and attendance leave them out;
  approved months stay as they were paid.
- **An owner has:**
  - no attendance: their punches are ignored, and there are no days,
    lateness, absences, reminders or missing-punch alerts;
  - no day-off balance, and no day off, permission, mission or missing
    punch to ask for;
  - no payslip at all;
  - no tasks or obligations (the owner's answer, 2026-11-26): the people
    pickers leave them out, so they have no points and no rating. The
    Owner switch is refused while someone has a task or an obligation
    still open, and names them, to be moved first; finished ones stay in
    their history;
  - no place in attendance reports or the head count.
- **An Owners list** (the owner's ask, 2026-11-26): beside Employees in
  the side menu, in the Employees page's look, for whoever may see
  employees. Owners leave the Employees list and are listed there, with
  their row's actions that still apply: edit, and the Owner switch;
  nothing about pay or points.
- Everything else is as their role gives: they still approve, review
  and rate what their role lets them.

#### How it's built (step 3)

In three PRs, each whole on its own:

- **3a, the mark, and pay:**
  - An `OwnerPeriod` table: each time someone is an owner, from the
    start of the month they're marked, in the company's calendar, to the
    start of the month they're no longer one. Kept as periods, not one
    date, so a month they were an owner in stays so when the mark is
    taken off, and a month already paid is never worked out as owed. One
    migration adds it, with Row Level Security on, and the permission
    `employees.set_owner`, Set owners, for the company, never one's own,
    an Admin's by the Super Admin alone (from 3b2, only an Admin is an
    owner, set by an Admin or the Super Admin), affecting pay; the built-in Admin
    role gets it, and each company's Admin role there is already.
  - On an employee's page, Owner among their details: since which month,
    or No, with Add to owners, or Remove from owners, for whoever may set
    it. The button is named by the words it shows, so asking for it by
    those words finds it; the dialog's title names the person. The dialog
    says what changes from the start of this month, then it's confirmed
    with a code and logged. It's refused
    while they have a task or an obligation still open, or done and
    awaiting review, naming each; while the payroll of this month or a
    later one is approved, as the change reaches every month from this
    one on; and once their contract has ended with a final settlement for
    this month or a later one, settled as they were then.
  - The payroll register leaves an owner out from the month they're
    marked; approved months stay as they were paid. Attendance works out
    no days for them from then, and their days in those months go, so
    their punches are kept but count for nothing.
  - A month is told apart by its calendar month, not by the moment it
    starts, so changing the company's time zone moves no one in or out of
    one.
  - A contract ended in a month they're an owner settles that month at
    nothing earned and nothing paid, and the End contract dialog says why.
  - No longer an owner: they're an employee again from the month it's
    taken off, worked out again from then; the months they were an owner
    stay so. Taken off in the month it was put on, it's as if it never
    was.
- **3b, what they're not asked for**, in two PRs:
  - **3b1, requests:** an owner this month is offered no day off,
    permission, mission or missing punch on the Requests page, and sees
    no day-off balance or permission allowance there, nor a day-off
    balance on their details. Asked for anyway, for a day in a month
    they're an owner, it's refused (OWNER_NO_ATTENDANCE), checked under
    the lock that marking an owner takes, so the two can't cross.
  - **3b2, the pickers and the work:**
    - The task and obligation pickers leave out whoever is an owner
      now, and giving one work is refused (ASSIGNEE_IS_OWNER), for the
      Super Admin too: creating, editing, transferring or reassigning a
      task, the bulk upload, and adding or reassigning an obligation.
      Work they already have stays theirs until it's moved.
    - New work holds each person it goes to, and marking an owner holds
      them alone, so the two can't cross: whichever comes second sees
      the first. A transfer's copy goes to everyone it's transferred to,
      those already on the task too, so each of them is held and
      checked, not only those added; one who's an owner is left off it
      to transfer it.
    - A repeating obligation makes its next one for the same people.
      Marking someone an owner is refused while one of theirs, finished,
      is still to make its next one, named with the open work; the
      next one is made in the overnight run, and moved then (decided on
      26 November). The overnight run itself, making a next one, leaves
      out whoever is an owner then, held as other new work is, so a next
      one deleted and made again doesn't go back to them; with only
      owners on it, none is made.
    - Reassign is in an open obligation's ⋯ menu for whoever edits
      obligations, not only where someone on it was deleted, so open
      work can be moved (decided on 26 November). A finished one isn't
      reassigned: it would rewrite who did it, and move the points it
      earned.
    - Only an Admin can be among the owners, not someone acting as one
      for a while, whose acting role would end on its own. An Admin with
      Set owners marks another Admin of the company, never themselves, as
      the Super Admin does; on anyone else's details there's no Add to
      owners. An owner's role isn't changed away from Admin while they're
      one: it's refused (OWNER_STAYS_ADMIN), to remove them from owners
      first (decided on 26 November). Someone made an owner before this,
      of any role, can still be taken off, by the same people.
    - Reassigning a task or an obligation, or transferring a task, holds
      the work first and reads who it has under that hold, so whoever
      was taken off it meanwhile and marked an owner isn't put back
      unchecked.
    - Attendance's person picker leaves them out, they get no check-in
      reminder for a day in a month they're an owner, and My attendance
      leaves an owner's side menu, as there's nothing there for them.
      Attendance's reports read days, which an owner has none of from
      3a; there's no head count screen yet, so nothing more there.
- **3c, the Owners list:** beside Employees in the side menu, in its look,
  for whoever may see employees; owners leave the Employees list. Their
  rows have Edit and the Owner switch, nothing about pay or points.
  - After Employees under People, its icon `Crown` (decided on 26
    November), for whoever sees the whole company's people: someone who
    sees only a team has no Admins in it, and only an Admin is an owner.
  - Each row: their name and email, Owner since and their status. Edit
    is for whoever edits an Admin, and Remove from owners for whoever may
    take them off, which opens the dialog their details have; never on
    one's own row.
  - No button to add one: an Admin is added to the owners from their
    details, where the dialog checks for work still open (decided on 26
    November).
  - The Employees list leaves owners out, and so does its count of names
    still missing a language. All users, the Super Admin's list of
    everyone, keeps them.

### 7.4 Limits on requests (Done, #431, #433 and #434, merged on 27 November)

- **Day off:**
  - "Today" is the company's, in its time zone, not UTC's.
  - It may be asked for from the first day not in an approved payroll's
    period (§7.10), never before the 1st of last month, up to a number of
    months ahead set in the policy: 1 unless changed.
  - It may not overlap a mission or another day off, as today.
  - The balance shows while asking, with a warning when it's short.
- **Permission hours:** the policy gets a choice of when they may be
  asked for:
  - before, or within the policy's hours after, as today; or
  - any day from the first day not in an approved payroll's period
    (§7.10), never before the 1st of last month, up to one month ahead of
    today.
  The allowance, the lengths, the number a month and the approval stay as
  they are.
- **Missions:** the policy gets how far back they may be asked for, in
  days: 7 unless changed. Today it's a year.
- **Missing punches:** no new limit for now, at the owner's word. How far
  back and how many a month can be added later.
- **In three PRs**, day off first:
  - **4a, day off (Done, #431):**
    - "Today" is the company's date, in its time zone, on the server and
      in the form.
    - The first day it may be asked for is the first day not in an
      approved payroll's period (§7.10), and never before the 1st of last
      month.
    - The last is today plus the policy's months ahead: the same date
      that many months on, or that month's last day where it has fewer
      (decided on 26 November: on 26 November, one month ahead is 26
      December).
    - The number is in the attendance policy, 1 to 12, 1 unless changed
      (decided on 26 November). A version saved before it reads as 1, so
      nothing is migrated. A company with Day off but without Attendance
      keeps 1.
    - Outside those days it's refused, saying which days may be asked
      for, and the form's date picker offers only them.
    - The balance shows while asking. Asking for more days than it holds
      warns, and doesn't refuse.
    - **As built:** one rule gives the days (`dayOffWindow`, in
      `lib/day-off-window.ts`): the earliest is the later of the 1st of
      last month and the day after the latest approved or paid payroll's
      period (§7.10); the latest is today plus the policy's
      `dayOffMonthsAhead` (the policy in force today), or 1 where the
      company has no Attendance or no policy. Asking reads it under the
      locks of the months its days fall in, so a month approved meanwhile
      can't let a day through, and refuses with `DAY_OFF_OUT_OF_RANGE`
      and the days that may be asked for; a day a final settlement
      counted is refused as for a month paid. The Requests page sends the
      days and the balance to the form; the days asked are counted as
      approving counts them (`workDays`). The policy's dialog and card
      show the months ahead, 1 to 12. `DATE_IN_PAST` goes: a day already
      passed may be asked for, within the days. A day off of a one-day
      type is that day throughout, whatever end is sent with it: its
      checks, its notice and its audit line (found by the tests: an end
      sent with one was checked for overlaps though never kept). Before
      anything is locked, a first look at the days refuses one far
      outside them at once, so an end years away isn't listed day by day
      nor its months locked; the look under the locks is the one that
      counts. Asking waits on those locks as long as an import may hold
      them (`LOCK_WAIT`), as approving does (Codex review on #431).
  - **4b, permission hours:** the policy's choice of when they may be
    asked for, as above, "around the day" as today unless changed.
    - **As built:** the permission hours rules get `when`:
      `AROUND_THE_DAY` (before, or within `afterTheFactHours` after, as
      today) or `ANY_DAY`. A version saved before it reads as
      `AROUND_THE_DAY`, so nothing is migrated. The policy in force today
      decides, as for day off's months ahead. With `ANY_DAY`, the days are
      day off's rule with one month ahead (`dayOffWindow`): from the later
      of the 1st of last month and the day after the latest approved or
      paid payroll's period, to today plus one month, today the
      company's. Asking reads them holding the date's months' locks, so a
      month approved meanwhile can't let a day through, and refuses a day
      outside them with `PERMISSION_OUT_OF_RANGE` and the days, before
      the date's months are checked as open; inside them, a day already
      passed may be asked for, whatever its hours. With `AROUND_THE_DAY`
      nothing changes. The day's balance (`/api/attendance/permissions/
      balance`) sends the days, or none around the day, so the form's
      calendar offers only them wherever it opens (Requests, a day on
      Attendance, check-in), and a refusal says them under the date, in
      the words day off's use, with their own (`daysText`, in
      `lib/day-off-window.ts` now, so the form needs nothing from day
      off's). The policy's dialog asks it after the row of its limits, a
      choice between two (radio buttons, as `DESIGN.md` §5.3 has a few
      options: a select cut "Any day, from last month to a month ahead"
      short on a phone), any day saying under it how its days are
      counted, the hours after shown only around the day; the card says
      which. Day off's window is read through one function with it
      (today, and the first day not paid).
  - **4c, missions:** the policy's days back, 7 unless changed, which
    every version reads as 7 from then on.
    - **As built:** the missions rules get `daysBack`, a whole number
      from 0 to 365, 7 to start. A version saved before it reads as 7, so
      nothing is migrated, and a company without a policy keeps 7. The
      policy in force today decides, as for day off and permission hours.
      The days a mission may be asked for run from today less `daysBack`
      to a year ahead, as before (`missionDays`); `missionSpan` takes them
      in place of today. A month whose payroll is approved stays no
      refusal (ATTENDANCE_PLAN.md §6.10, decision 16), so the days don't
      read the payroll and asking takes no lock for them. A date outside
      them is refused with `MISSION_OUT_OF_RANGE` and the days. The
      Requests page sends the days, so the form's calendars offer only
      them, and a refusal says them under the dates (`daysText`, with the
      missions' words). The policy's dialog asks it under Employees can ask
      for missions, while that's ticked; unticked, what was there is kept.
      The card says it under the missions' line.

### 7.5 Salary advances (Done, #444, #445, #449 and #452 to #455, merged 28 to 29 November)

- **Two names:** today's Cash advances, money given to spend and return,
  become Custody in English, as they're العُهد in Arabic. The new one is
  Salary advance (سلفة).
- **Asking:** the employee types the amount and the months (1 to 24), and
  picks this month's payroll or next month's for the first installment
  (next month's when this month's is approved). They see each month's
  amount before sending.
- **The policy decides**, each editable, in Company Settings:
  - the most one may ask for: 2 months' salary unless changed;
  - whether only one may be open at a time;
  - how long someone must have worked first;
  - the most a month's installment may be: a percentage of the net pay
    after all the payroll deductions (§7.12), 10% unless changed, Egypt's
    legal limit (§7.9). It can be set higher too, as a company may be
    outside Egypt (the owner, 27 November);
  - what happens when an installment would be over it: Block or Warn, a
    choice, Block unless changed. Block keeps the months from going below what the
    limit allows, for the employee asking and for the approver.
- **No cap at payroll** (the owner, 27 November): once approved, each
  installment is taken in full, even in a month whose pay came out lower.
- **The employee's consent,** which the law asks for in writing: the
  request says how much will be taken from each payslip until it's
  repaid, and sending it agrees to that, kept with its date and time.
- **Approving:** on the Requests page, with a new permission. The
  approver may change the months and the start, and picks how it's paid:
  cash or bank transfer.
- **Paying it back:** each payslip from the start has a line, such as
  "Salary advance, installment 3 of 6". The last installment takes the
  rounding. No interest.
- **The balance** shows on the employee's page and on one's own profile.
- **Managing**, with a permission: settle it early, or move an
  installment.
- **At the end of a contract,** the final settlement asks whoever makes
  it: take what's left now, or keep the installments going (the owner,
  27 November). Kept going, as there are no payslips after someone
  leaves, what's left stays on their record as money they owe, marked
  paid when it's received.

Built in steps, each a PR or more, the screens' DESIGN.md entries first:

1. **Custody's new name** (Done, #444, merged on 28 November): in English, Cash advances become
   Custody, as they're العُهد in Arabic (`DESIGN.md` §3.4, Custody, not an
   advance). Every English word for them changes: the Costs page's tab,
   My custody, Company Settings, the permissions, the audit log, the
   debts and a contract's end, Transfer task, and the refusals the server
   gives. "Advance" is then left for the Salary advance. Only words: the
   translation keys, addresses, permissions' codes, the database and the
   Arabic stay as they are.
2. **The policy** (Done, #445, merged on 28 November): a card of its own on Company
   Settings' Payroll tab, Salary advances, under Payroll deductions
   (`DESIGN.md` §5.5, Salary advances), for whoever may change settings
   and shown to whoever may only see them, as the two above it are.
   - What it holds, each a column on the company, with these defaults:
     the most one may ask for, 2 months' salary (0.5 to 12); the months
     worked first, 3 (0 to 120, a whole number); only one at a time, on;
     the most per installment, 10% (1 to 100); the most for all debts
     together, the law's 25% (§7.12), never below an installment's; and
     over a limit, Block or Warn, Block.
   - Saved through a route of its own, as Payroll deductions is, with
     what's wrong said under each field by the same rules the server
     refuses by, and in the audit log on the company.
   - All debts together isn't Payroll settings' share taken for debts:
     that one caps what a payslip takes for a debt, and stays as it is;
     this one is checked when an advance is asked for, in step 3.
   - Nothing reads it yet, and the note says employees can't ask for one
     yet.
   - Over a limit's line, for the option picked, is read with its group:
     the choice block (`DESIGN.md` §5.3) takes a line under it, as a
     field takes a hint.
   - **The permissions move** to the steps that first use them, as a
     permission nothing checks isn't offered in the role editor: approving
     to step 3, managing to step 5.
3. **Asking and approving,** on the Requests page, with the permission to
   approve, in two PRs (the owner said Start to this, 28 November):
   - **3a, asking** (`DESIGN.md` §5.5, Asking for a salary advance; built, #449): One PR, after #448: #449.
     - A table of its own, `SalaryAdvance`, with RLS on as every table's
       is: whose, the company, the amount, the months (1 to 24), the
       payroll month of the first installment, its status (waiting,
       approved, rejected, withdrawn), what the limits were measured
       against (the monthly salary, its net pay, and a month's recovery
       of their other debts), whether it was sent over a limit and which,
       and the consent: the words agreed to, in the language they were
       shown in, and when. Checks in the database hold what it may be.
     - The limits measured against the net pay, the owner's choice (27
       November): the monthly salary less the payroll deductions, their
       own where they have them. Not the last payslip's, which a new
       joiner hasn't, and which moves with each month's attendance.
     - What asking offers is worked out by the server, for the page and
       a route of its own, and asking is checked again by the same rules
       when it's sent, in one transaction holding the person's row, so
       two sent at once aren't both kept where only one may be open.
     - The installments: the amount over the months, down to the
       piastre, the last taking the rounding. Pure, in its own file, read
       by the dialog and the server alike, as the consent's words are.
     - On the Requests page, a kind of its own, on Mine, withdrawn while
       it waits. To review has none until 3b. Asking and withdrawing are
       in the audit log.
     - Until 3b, an advance asked for waits, as nobody can approve it
       yet; the Salary advances card's note says so.
   - **3b, approving,** with `salary_advances.approve`, given to the
     built-in Admin roles as earlier permissions were: on To review, with
     the same limits, the months and the start changed if need be, and
     how it's paid, cash or bank transfer (`DESIGN.md` §5.5, Approving a
     salary advance; the owner said Start 3b, 28 November; built, #452).
     One PR, after #451: #452.
     - **Built as planned,** with these details settled while building:
       the request keeps what its limits were measured against when it
       was asked for, and the audit log has what they were when it was
       approved; the step-up code is asked for before the request is read
       again, so one withdrawn meanwhile is said to be once the code is
       entered; a reason is up to 300 characters in the reject dialog,
       as the table holds it; and the months are filled in as asked, in
       the page's digits.
     - **From Codex's review:** a notification opens the Requests page on
       the request's own tab and status, as every other kind's does: the
       page looks it up among salary advances too, so a decision opens on
       Mine, Done, and one asked for on To review, Waiting.
     - **The permission:** `salary_advances.approve`, Approve salary
       advances (code 97; the catalogue's version 18), in Payroll, at the
       company's scope, high-risk as it lends money, and never on one's
       own. The built-in Admin role is given it by its migration, as
       `employees.edit_contract_start` was (#425), and no other role, so
       each company ticks it for whoever else approves.
     - **The table, only added to:** what was asked (the months and the
       first installment) kept beside what's approved, filled in for those
       already asked for; how it's paid, Cash or Bank transfer; when it
       was decided, and by whom; and why it was rejected. Checks in the
       database: decided exactly when approved or rejected, and paid some
       way exactly when approved.
     - **What may be approved** is worked out by asking's own rules, for
       whoever asked, now, with this one left out of their open advances
       and their other debts. Approving checks it all again in one
       transaction holding the person's row, as asking does, then the
       request's, so it's approved as shown or not at all, and once:
       withdrawing and deciding take it only while it waits.
     - **The step-up code** is asked for when approving, by the
       permission's own rule (`lib/step-up.ts`); rejecting asks for none.
     - **The Super Admin decides none,** as they ask for none: To review
       has salary advances for a company's own approvers alone.
     - **Told:** whoever holds the permission in the company is told when
       one is asked for, the asker left out; whoever asked, of what was
       decided. Both open it on the Requests page.
     - **In the audit log,** on the request: approved, the terms, how it's
       paid, what was asked where it changed, and what the limits were
       measured against; rejected, why.
     - **Nothing is taken from payslips yet:** that's step 4. Open for the
       owner: an advance approved before step 4 is merged has a first
       installment whose payroll may be approved meanwhile. Suggested:
       step 4 straight after, and step 4 moving any installment whose
       payroll was approved without it to the next.
4. **Paying back:** the payslip's line, and the balance on the employee's
   page and one's own profile (`DESIGN.md` §5.5, Paying back a salary
   advance; the owner said Start step 4, 28 November; built, #453). One
   PR, after #452: #453.
   - **Built as planned,** with these details settled while building: the
     card is on the profile's form too, as one's own profile opens there;
     an approved month's installments are read from its payslips' lines,
     whose English label keeps the numbers the page says in its language;
     and the faults list names the two codes an approval undoes itself
     with, a stale or unreadable installment line.
   - **The payslip's line:** "Salary advance, installment 3 of 6", under
     Deductions, after the payroll deductions, which the limits were
     measured after, and before a debt's recovery, which stays last. Its
     source is the salary advance, so the line is translated, and traced
     back, by it. Not on a payslip of someone left out of the month.
   - **Taken in full** (the owner, 27 November): a payslip whose pay is
     less pays 0, and the rest is carried as a debt, as any deduction's
     excess is. Nothing new: the payslip already floors at 0 and carries.
   - **One a month, in order:** each month's payroll takes the next
     installment not taken yet, from the first one's month. This answers
     the owner's open point the suggested way: an installment whose month
     was approved without it moves to the next, as does one of a month
     that took none. Production had no salary advances and only
     November's draft when this was built, so none was missed.
   - **The table, only added to:** how many installments are taken, and
     when it was repaid, on `SalaryAdvance`, with checks in the database:
     never more than its months, only on an approved one, and repaid
     exactly when all are taken. What's paid back is worked out from them,
     as the installments are.
   - **Approving the month** counts each installment line on the salary
     advance, and the last marks it repaid, in its transaction. It holds
     the company's salary advances being paid back first, in one order, so
     two months approved at once can't take the same installment.
   - **A month approved** shows on the Payroll page the installments it
     was approved with, from its payslips, not the next ones: the page
     works an approved month out again, and the count has moved on since.
   - **Open:** a salary advance repaid isn't open any more, for Only one
     at a time and their other debts. One being paid back still counts its
     installments.
   - **The balance:** a card on their profile, Salary advances, under
     Payroll deductions, by its own route, asked what their salary is
     asked: whoever may see salaries over them, and their own. Each
     approved one with what's paid back, what's left and the next
     installment.
   - **At a contract's end:** nothing changes until step 5; the final
     settlement doesn't take what's left yet.
5. **Managing, and a contract's end:** settling early, moving an
   installment, and the final settlement's question, with the permission
   to manage. In two PRs, as the owner answered on 28 November:
   - **5a, managing** (`DESIGN.md` §5.5, Managing a salary advance; the
     owner said Start step 5, 28 November; built, #454): settling early
     and moving the next installment, on the Salary advances card of the
     person's profile. One PR, after #453: #454.
     - **Built as planned,** with these details settled while building:
       received, all its installments are counted and it's repaid, so
       whatever reads "repaid" treats it so, and the card tells payslips
       and settling apart by the installment it settled from; by payroll,
       it's a flag, so moving it moves that month too; a line for all
       that's left is counted only on one settled so; and the card's route
       says whether its viewer may manage, the service checking again.
     - **The permission:** `salary_advances.manage`, Manage salary
       advances (code 98), high-risk as it moves money, so the step-up
       code is asked for; never on one's own, and the Super Admin manages
       none, as they approve none. Given to the built-in Admin role, and
       by the migration to the Admin roles already there, as approving
       was (#452).
     - **Settle early,** either way, picked each time (the owner, 28
       November): received in cash or by bank transfer, repaid at once;
       or taken by the next payroll, the next month that takes an
       installment taking all that's left instead, in one line, "Salary
       advance, installments 3 to 6 of 6", and approving it marking it
       repaid. Settled, it isn't offered again; one settled by the next
       payroll can still have its month moved.
     - **Move the next installment,** later only (the owner, 28
       November): any of the 12 payroll months from the first it may be
       taken in, which is the month after the company's last approved
       payroll and never before its first installment's month, without
       the one it's due in. The installments after it follow, one a
       month, as they already do. Moved back, a move is undone.
     - **The table, only added to:** how it was settled (in cash, by bank
       transfer, or by payroll), when, and from which installment; and
       the payroll month its next installment is moved to. Checks in the
       database: settled all at once or not at all, only an approved one,
       a received one repaid; moved with a month of 1 to 12.
     - **Each checked again** after the step-up code, in one transaction
       holding the salary advance: refused as changed meanwhile where an
       installment was taken, it was settled or moved, or the month isn't
       offered now. A month's approval holds the company's salary
       advances being paid back first, so the two take turns.
       - **Against all the dialog showed** (Codex's review on #454): the
         installments taken, how it's settled, if it is, and the payroll
         month its next is due in, the dialog sending them back. So one
         settled by the next payroll, or moved, meanwhile isn't moved or
         settled as if it weren't; nor one whose month was approved
         without taking it.
       - **Read again repaid,** neither dialog stays open.
     - **Asking counts all that's left** of one settled by the next
       payroll among the other debts it weighs, as that month takes it
       (Codex's review on #454).
     - **The card** says what payslips took before it was settled, and,
       under Settled early, what was left and how; Next installment, the
       month it's moved to, or all that's left.
     - **Told,** without figures, the bell opening their profile; and in
       the audit log, on the salary advance.
   - **5b, a contract's end** (`DESIGN.md` §5.5, A salary advance at a
     contract's end; the owner said Start 5b, 29 November): the final
     settlement's question, take what's left now or keep the installments
     going, as decided above. One PR, after #454; built, and merged as
     #455 on 29 November.
     - **Built as planned,** with these details settled while building:
       what the settlements took is kept on the salary advance, so what's
       left is what its installments haven't paid back less that, and one
       taken once stays taken, ended again; the payroll no longer takes
       one taken, even reinstated, nor counts it among a month's debts;
       one settled by the next payroll and then by a contract's end isn't
       the payroll's any more, so it's marked received; and the
       settlement's figures are said without the currency, "Less: salary
       advances", as its lines are.
     - **Codex's review on #455,** four findings, all fixed:
       - **Settled by the next payroll, then kept:** while payroll may
         still take it, before they've left or reinstated, it's still
         shown and checked as settled so, as payroll takes all that's
         left. Only taken, or kept once they've left, isn't it the
         payroll's any more.
       - **Taken in full, the installments payslips took are kept:** the
         installment the final settlement took it from is kept on the
         salary advance (a new column, in a migration of its own, only
         added), so Paid back doesn't count what the settlement took too.
       - **One approved while End contract is open:** ending is refused
         as unanswered, and the settlement is worked out again, so the
         question shows, with what's wrong under it.
       - **The settlement's figures aren't left busy** once they're
         worked out for the date and the answer picked.
     - **Codex's second review on #455,** four findings, all fixed:
       - **Kept, no payslip takes an installment once they've left:**
         payroll lists those who've left too, for the month they left in,
         so its installments are read as owed there, as the card does.
       - **Ending holds the person first,** as asking and approving do,
         so one approved while it's worked out is refused as changed.
       - **Settle early and Move compare what's left too,** so one a
         later settlement took more of meanwhile is refused as changed.
       - **A Super Admin ending a contract:** the audit row on each salary
         advance names them as a Super Admin, not as a person in the
         company, so ending one isn't refused by the database.
     - **Codex's third review on #455,** two findings, both fixed:
       - **Ending compares what End contract showed:** it sends what's
         left of their salary advances as shown, and ending compares it,
         holding them, with what's left now, so one approved while it
         was open is refused as changed, the answer picked or not, and
         never taken with figures nobody saw.
       - **Settle early and Move hold the person first,** then the salary
         advance, as ending a contract does, so the two never wait on
         each other: one waits for the other, and is refused as changed
         where it changed.
     - **The owner's answers, 29 November:**
       - kept going, what's left stays on the salary advance, owed since
         their contract ended, and Settle early's received in cash or by
         bank transfer marks it received; reinstated, payroll takes the
         installments again;
       - taken, but the settlement pays less than what's left: it takes
         what it can, and the rest stays owed on the salary advance, as
         one kept going;
       - one question for all of a person's salary advances being paid
         back.
     - **In End contract,** where they have one being paid back and the
       company has Payroll: under the settlement, what's left of them, and
       a choice of two, Take it from the settlement or Keep the
       installments going, none picked until one is. Picked, the
       settlement is worked out again for it, the figure confirmed being
       the figure recorded. The server refuses ending one without an
       answer.
     - **Taken:** after the debts the settlement already takes, in the
       order they're approved, at most what's left of what it pays.
       Taken in full, it's repaid; in part, the rest stays owed, and no
       payroll takes it, reinstated or not. On the statement, a line
       "Salary advances" before Payable, and in its email.
     - **Kept:** nothing on it changes, so no payslip takes an
       installment once they've left, and payroll takes them again if
       they're reinstated.
     - **Owed** (taken in part, or kept once they've left): the card says
       so in place of the next installment, Settle early offers the two
       received ways alone, and Move isn't offered.
     - **The table, only added to:** on the salary advance, what a
       contract's end picked, from which settlement, and what it took; on
       the settlement, what it took of salary advances and what stays
       owed.
     - **Checked again** in the transaction ending the contract, holding
       their salary advances: one changed meanwhile is refused, and the
       settlement worked out again.

### 7.6 Rating finished work (Done, #457, merged on 29 November)

- **Points come from the rating.** A task's or an obligation's points are
  no longer set when it's made. When the work is done, each person on it
  is given 1 to 10 points for their part: their appraisal for it.
  Difficulty leaves the task and obligation forms.
- **The flow:**
  - a task: approved, then paid, then Awaiting rating, then Completed.
    One with no cost goes from approved to Awaiting rating;
  - an obligation: approved, then Awaiting rating, then Completed.
- **Who rates:** new permissions, rate tasks and rate obligations, given
  to the roles the owner picks. Nobody rates their own work.
- **Rating:** for each person, 1 to 10 points, quick tags that change
  with the points, and a note, needed for low points. One submit for
  everyone on it; a rating can't be changed, and the submit says so
  before it's sent.
- **Rate later:** the card stays at the top of the task, a reminder comes
  the next morning, and Home shows a "Waiting for your rating" count, with
  a filter on Tasks. (Rate later itself was removed in §7.56; the count
  and the filter stay.)
- **What employees see,** a company setting: their points only, or their
  points with the tags and the note.
- **Work already approved or paid** when this ships finishes the old way,
  and points already given stay.
- **The look:** the canvas above. DESIGN.md says how the scale looks
  first, in its own commit.
- **Decided further (the owner, 29 November):**
  - **Who rates:** every role holding Review submitted tasks is given Rate
    tasks, and every role holding Approve or reject obligations is given
    Rate obligations, at the same scope (the team, or the whole company),
    by their migrations, so nothing changes until it's unticked, as
    access reviews were (#439).
  - **What employees see:** their points, with the tags and the note,
    unless the company changes it, as the canvas draws it.
  - **From the canvas:** the scale's words (1 to 2 Poor, 3 to 4 Fair, 5 to
    6 Good, 7 to 8 Very good, 9 to 10 Excellent); the tags, What went
    well? for 7 or more (On time, Accurate, Clear notes, Good with the
    client) and What could be better? below it (Late, Needed fixes,
    Missing notes, Unclear to the client); and a note needed for 4 points
    or fewer.
  - **Shipped tonight with 9c and the names' last steps,** as stacked PRs
    (below, §7.8).
- **The build** (one PR, built on 9c's, `DESIGN.md` first):
  - **Kept:** a table of ratings, one row a person and a task or an
    obligation: their points, the tags picked, the note, who rated and
    when, held to the rules by checks of its own (1 to 10, a note for 4
    or fewer, the tags that go with the points), row-level security on.
  - **Which work is rated:** a task or an obligation approved from now on
    is marked as rated work. Paid, a task marked so waits for its rating;
    one approved before finishes as Completed, as it did. Points no longer
    move with a status for rated work: they're added once, with the
    ratings, and taken back if it's deleted or reverted.
  - **The new status:** Awaiting rating, added to a task's statuses and to
    an obligation's. A repeating obligation's next one is made once it's
    awaiting rating, as once it's approved.
  - **Permissions:** Rate tasks and Rate obligations, new codes; every
    role holding Review submitted tasks, or Approve or reject
    obligations, given them at the same scope by migration, and the role
    templates naming those, as #439 did.
  - **Rate later** keeps who chose it, for which work; a morning run sends
    each their reminder once, if it's still waiting.
  - **What people see:** a company setting, their points with the tags
    and the note unless changed.
  - **Found while building it** (`DESIGN.md` §5.5, 099ed504):
    - **The Super Admin** may rate any work, as they may approve it. A
      rating they give keeps no rater (they're not one of the company's
      people) and reads "Rated on". Rate later is refused for them: the
      reminder is a notification, which doesn't reach them.
    - **An obligation's assignee** no longer marks it completed, which
      the server still let them do though no screen offered it: it would
      skip its approval and its rating. Awaiting its rating, only the
      rating completes it.
    - **The bulk template** keeps its Points column, hidden and empty, so
      the columns after it stay where they were and a file made before is
      read as it was, its points passed over.
    - **Typed points** show on the page only for work approved before
      ratings; rated work's points are its ratings.
    - **A rating is refused** if the work has moved on, or someone else
      rated it first, and the page is drawn again.
  - **Codex's review on #457:**
    - **A rated obligation moved back or rejected** isn't rated work any
      more, and its ratings, with the points they gave, are taken back.
      Approved again, it waits for a new rating, the old one taken back
      first. Archived, it keeps them.
    - **A rated task marked unpaid** is back to Approved but still
      decided: it isn't reviewed again, which would have undone the
      rating and left its points. Paid again, it's completed.
    - **Waiting for your rating** is on someone's own dashboard too, under
      Needs your review: someone may rate obligations without seeing
      others' tasks, and had no way to see what waited for them.
    - **Rate later after Rate now** folds the card into the note again;
      Rate now had kept it open.
  - **Codex's second review on #457:**
    - **An obligation waits for its rating only by being approved.** Sent
      as waiting directly, it's refused ("Approve it instead"): it would
      have waited with no rating due, and, once rated, been sent back
      without its ratings taken back.
    - **Taking ratings back holds the work first**, as rating does. A
      rating given at the same moment as the work is deleted or reverted
      finishes first, and is taken back with the rest, not left behind
      with its points.
    - **Rate later isn't offered to the Super Admin.** It reminds someone
      in the company, so the button isn't on their card; the server
      already refused it.
  - **Codex's third review on #457:**
    - **Paying a task holds it first**, as Mark all as paid and rating do.
      Paid again while it's being rated, it waits for the rating, then
      stays completed; before, it went back to waiting for a rating that
      could never be saved.
    - **Someone added to the work while the card is open** gets an empty
      draft, not rated yet, and Send ratings waits for them. Before, the
      card broke.
  - **Codex's fourth review on #457:**
    - **A team's rating tile opens the team's obligations.** Seen for a
      team, Obligations opens on one's own, which never wait for one's
      rating; the tile now opens the team's tab.
    - **Rate later waits for the next morning,** as the card says. One
      asked for just before the 06:00 UTC run went out a minute later; now
      only those asked for on an earlier day, the company's day, are sent.

### 7.7 Obligations with a client (Done, #435 and #436, merged on 27 November)

- An obligation may have a client, picked as a task's is. Each time a
  repeating one comes round, it keeps the client.
- The client shows in the obligations list and an obligation's details,
  and the list can be filtered by client.
- No Obligations section on a client's page: the owner decided against
  it on 27 November, after it was first decided. Instead, View
  obligations beside View tasks on its details opens the Obligations
  list filtered to it.
- Whether picking a client fills in their responsible accountant, and
  whether clients see their obligations, wait for the client's area
  (`CLIENT_PORTAL_PLAN.md` §13).

Built in two PRs:

- **7a, an obligation's client** (Done, #435; as built, DESIGN.md §5.5,
  An obligation's client):
  - `Obligation.clientId`, optional, an index, and the client's foreign
    key, set to none if the client is deleted. The migration only adds.
  - **Picking:** Add obligation has Client under the description for
    whoever may see clients, "No client" first, then the clients that
    aren't archived. The server takes it as for a task: the client must
    be there, the obligation's company's, and not archived, and it's held
    while the obligation is written, so one archived meanwhile is refused.
    A refusal is said under the select. A Super Admin's pick is the
    company's it was made in: switching company, or picking all of them,
    sends none (Codex's review of #435).
  - `obligations.create` works with less without `clients.view` (no
    client can be picked), as `tasks.create` does (§5.1, rule 3).
    Editing an obligation (§7.32) also works with less without
    `clients.view`: the client stays as saved.
  - **Coming round:** the next one of a repeating obligation has its
    client, archived since or not.
  - **Shown:** in the list, under the title, for anyone who sees the
    obligation, and first in an obligation's page's details.
  - **The filter:** Client on the list and `GET /api/obligations`
    (`?clientId=`, `none` for no client), narrowing what's in scope,
    never widening it.
  - **Deleting a client:** one with obligations is archived instead, as
    one with tasks or records is, so they keep it.
- **7b, View obligations** (Done, #436; DESIGN.md §5.5, An obligation's client), in
  place of an Obligations section on a client's page (the owner, 27
  November):
  - A link beside View tasks, on the end of the client's details'
    heading, opening the Obligations list filtered to the client
    (`?clientId=`), as View tasks opens Tasks.
  - For whoever may see obligations (`obligations.view`). Someone who sees
    only their own has a list the client filter doesn't narrow (7a), so
    it isn't offered to them.

### 7.8 Order (Decided)

1. The contract start date (§7.2), which also fixes §7.1's days.
2. Recalculate on the Payroll page (§7.1).
3. Owners (§7.3).
4. Clearer words on Exceptions (§7.11).
5. Payday and the attendance period (§7.10), 10a to 10f, as the limits
   on requests' first day follows the period. With step 4, in one PR,
   each step in its own commits (the owner, 27 November).
6. Limits on requests (§7.4): day off first, then permission hours and
   missions.
7. Obligations with a client (§7.7).
8. A salary change's payroll (§7.13), a fix found on 27 November.
9. Payroll deductions (§7.12), then salary advances (§7.5), Custody's new
   name first, as an installment's limit is worked out on the net after
   them. Then a final settlement taking the payroll deductions (§7.12,
   9c), decided on 29 November.
10. Rating finished work (§7.6): DESIGN.md first, then tasks, then
   obligations.

A step may take more than one PR.

**Stacked, for one night's merging (the owner, 29 November):** 9c, then
rating finished work (§7.6), then the names' last steps (§3.1), are built
one after another and opened together, each on its own branch built on
the one before: 9c on the usual branch, `claude/practical-curie-lec92x`,
then `claude/practical-curie-lec92x-rating`, then
`claude/practical-curie-lec92x-names`. Each PR is against the one before,
so it shows only its own changes, and is pointed at main when the one
before is merged. They're merged in that order, on the owner's word.

**From 3 December (the owner):** 33a (#466), then §7.29, then 33b, 33c
and 33d (§7.33), then §7.34, then §7.24, then the other open items (§7.30,
§7.31, §7.32, §7.12's refinements, 25b-3, 25c), then employee appraisal
(§7.38), then rating optional (§7.36) and back to In progress (§7.37), and
§7.35 last, reviewed again first.

### 7.9 Open (Answered on 27 November. Done, #445 and #449, with §7.5)

1. **The law's limit on installments:** Labour Law 14 of 2025 lets an
   employer take at most 10% of the wage a month to repay a loan, with no
   interest, and the same for wages paid ahead (article 113); all debts
   together, at most 25% of the wage after income tax (article 114).
   Nizmo could stop an installment over it, warn, or take the most from
   the policy (10% unless changed).
   **Decided by the owner on 27 November** (§7.5, §7.12): the limit is
   of the net after all payroll deductions, 10% unless changed, and may
   be set higher for a company outside Egypt; an installment over it is
   blocked or warned of, a setting, Block unless changed; there's no cap at
   payroll; and at a contract's end the settlement asks whether to take
   what's left or keep the installments going.

### 7.10 Payday and the attendance period (Done, #430, merged on 27 November)

Talked through with the owner on 2026-11-27, from a question about
approving a month early, and decided the same day.

- **Why:** today a month's payroll can be approved before the month ends.
  Approving works its attendance out up to yesterday, then freezes the
  month, so the days from then to the month's end are never measured.
  Omar, absent on 30 November after November was approved on the 26th,
  is counted nowhere.
- **The attendance period,** set as "Payroll closes", in the Payroll
  settings beside payday, for every company, as the same rules apply
  with attendance in payroll or without it (the owner, 27 November):
  - "On the month's last day": the calendar month, as today, unless
    changed;
  - "On day [1 to 28]": that day is counted. Closing on day 24,
    November's payroll counts attendance from 25 October to 24 November,
    and December's from 25 November to 24 December.
  - **From the period:** the attendance lines: absence, lateness, early
    leave, overtime and the mission allowance.
  - **Still by the calendar month:** salary and its changes, joining and
    leaving, the contract start, bonuses and deductions, permission hours
    and the number of requests a month, owners, and attendance's monthly
    views.
  - The payslip says which days: "Attendance: 25 October to 24 November".
  - **Changed,** it counts from the first month not yet approved. That one
    period is shorter or longer, with no gap and no overlap.
  - Without attendance in payroll, it decides when the month may be
    approved, and payday comes after it, as with attendance.
- **Approving waits for the period's end:** November may be approved from
  the day after its period ends: 25 November up to day 24, or 1 December
  with the month's last day. Before then it's refused, saying from when,
  and that a cut-off allows it sooner.
  - Approving freezes the period's days, not the calendar month's. A
    punch, request or correction on a frozen day is refused; one after
    the period goes to the next month's. The places that freeze by month
    today (about 15) move to the period.
- **Payday,** where it's set today, in the Payroll settings:
  - "On day [1 to 28]" or "On the month's last day";
  - in the payroll's own month, as today, or the month after;
  - on a day off, it moves to the working day before, unless changed to
    the working day after. "Don't move it" isn't offered (the owner,
    27 November). A day off is:
    - a weekend day, by the attendance policy in force that day (Friday
      and Saturday without one);
    - a public holiday the company applies, not one it works through, nor
      while its public holidays are off;
    - a company holiday.
  - A holiday added later, such as Eid once its dates are announced,
    moves it too, until the month is marked paid.
  - **It comes after the period.** A payday that doesn't is refused when
    the settings are saved, saying why, such as: "Payday has to come after
    payroll closes, so the month can be approved before it's paid. Pick a
    day after the 24th, or pay in the month after." In the month after,
    any day is after it.
  - **No company is left breaking it:** the release that adds the rule
    moves each company onto settings that follow it, so there is nothing
    to warn about. Should one still break it, approving its month is
    refused, saying why and where to change it.
  - **Moving back never goes into the period:** where the working day
    before is inside it, payday moves to the working day after instead.
  - The Payroll page shows the month's payday, moved: "Payday: Thursday
    26 November".
  - In Nizmo it decides final settlements (whether the leaving month is
    already paid: never, in the month after) and debts' due dates. Nizmo
    doesn't move the money; Mark paid records that it went.
- **Change this month's payday:** on the Payroll page, for whoever may
  approve payroll, until the month is marked paid. For a one-off, such as
  paying before Eid.
  - A day picked by hand stays where it's put, even on a day off.
  - Before approval, this month's period can end sooner with it:
    "Attendance counts up to", the day before the new payday unless
    changed. The days after go to next month's period, which is that much
    longer, with no gap and no overlap. With the period up to day 24,
    payday the 28th and Eid off from the 22nd to the 25th, paying on the
    21st counts attendance up to the 20th; the 21st to the 24th go to the
    next month.
  - After approval only payday can change, and it still comes after the
    period.
  - It's in the audit log, and the Payroll page says "changed for this
    month". The next month goes back to the setting.
- **Final settlements:** a leaver's attendance runs from the day after the
  last approved period to their last working day.
- **What each approved month keeps:** its period's first and last days and
  its payday, as it keeps its payroll day today, so a later change never
  restates a month already approved.
- **Companies today:** the period is the month's last day, payday stays in
  the payroll's own month, and it moves to the working day before. Nothing
  approved or paid changes.
- **A new company:** payroll closes on the month's last day, and payday is
  day 1 of the month after, so its settings follow the rule from the
  start.
- **The live company with attendance in payroll** (checked read-only on
  27 November): payday on the 28th, with the calendar month as its
  period, so payday comes before the period ends, which this part
  refuses. The owner decided on 27 November:
  - payday on day 1, in the month after, and the period stays the
    calendar month. A month is approved and paid on the 1st.
  - Where the 1st is a day off, the working day before is the period's
    last day, so it moves to the working day after: 1 January 2027 is a
    Friday, so December is paid on Sunday 3 January.
  - A leaver is always owed their days, as nothing is paid ahead.
  - Its first month on the new payday is paid on the 1st of the next
    month instead of the 28th, once, a few days later; no month is paid
    twice or missed.
- **The other live company** (checked read-only on 27 November): payday
  on the 25th, in its own month, without attendance in payroll, and no
  payroll yet. The same rules apply to it, so the owner decided on 27
  November: payday on day 1 of the month after, too.
- **Both are moved by 10b's migration,** which the merge confirms: every
  company whose payday doesn't come after its payroll's close is paid on
  day 1 of the month after, its period staying the calendar month. That
  is each company there is today, so no company's own settings are
  written by hand.
- **In six steps,** each with DESIGN.md first where a screen changes, then
  its plan, then the code:
  - **10a, payday:** a day or the month's last day, its own month or the
    month after, the move off days off, never back into the period (the
    calendar month until 10b), the Payroll page's payday, and settlements
    and due dates by it.
  - **10b, the period:** "Payroll closes" and its dates, payday after it,
    every company moved onto settings that follow it, and approving
    refused where one still doesn't.
  - **10c, payroll by the period:** the attendance lines from it, and the
    payslip's line.
  - **10d, freezing by the period:** approving waits for its end, and
    frozen days are the period's.
  - **10e, a period changed:** the shorter or longer one, and final
    settlements.
  - **10f, Change this month's payday,** with this month's period, and
    Recalculate by the period.

#### How it's built (steps 4 and 5, PR 430)

- **The settings,** on Company, in one migration with the runs' fields:
  - `payrollCloseDay`: 1 to 28, or none for the month's last day;
  - payday: `payrollDay` (1 to 28), `paydayLastDay`, `paydayNextMonth`
    and `paydayMove` (`BEFORE` or `AFTER`).
  - The migration moves every company whose payday doesn't come after its
    close (each one there is today) onto day 1 of the month after, then
    makes that the default for a new company. Nothing else of theirs
    changes.
- **Each month's run keeps** its period's first and last days and its
  payday (`periodStart`, `periodEnd`, `payday`), set when it's approved;
  runs approved before keep the calendar month and the payday they had.
  A draft's `periodEnd` and `payday`, with `paydayChanged`, are this
  month's own, from Change payday.
- **The dates, worked out in one place** (`lib/payroll-period.ts`, pure,
  and `lib/services/payroll-period.service.ts`, which reads them):
  - a month's close: its run's `periodEnd` where it has one; where the
    month after is approved, the day before that month's first day, as
    an approved month's period never moves; otherwise the setting's day,
    or the month's last day;
  - its period: from the day after the month before's close to its own
    close, so a changed close makes one period shorter or longer, never
    a gap or an overlap;
  - which payroll month a date belongs to: its own month's, up to that
    month's close, and the next month's after it;
  - payday: the setting's day in the payroll's own month or the next,
    moved off a day off (a weekend day by the attendance policy in force
    then, Friday and Saturday without one; a public holiday the company
    observes; one of its own) the way the setting says, and moved
    forward instead where moving back reaches the period.
- **The rule,** on save in the company's settings and again on approving:
  payday comes after the close: always in the month after; in the own
  month, a day after the close day, or the last day with a close up to
  the 27th, February's 28th being the shortest last day. Approving checks
  the month's own payday, one changed for it included, against its
  period, and again once it holds the month locks: a payday changed to
  the setting's close stays where it's put when the close later moves.
- **Payroll reads the period:** the attendance lines, the days still to
  settle, the overtime left undecided and the days stamped as paid, from
  the period's dates; the days rebuilt before approving are those of the
  calendar months the period touches.
- **Freezing by the period:** the month locks are taken, and checked, for
  the payroll months the dates written fall in, not their calendar
  months. Approving takes its month's and the next's. A writer takes,
  for each date, its calendar month's lock and the next's, the two
  payroll months it can fall in, before reading which of them counts it:
  a payday changed or a month approved in between can't move it. A rebuild of a
  calendar month rebuilds the days not yet frozen, and records what
  changed on the frozen ones, as it did for a whole month. Owners, the
  contract start and joining keep the calendar month, as the payslip's
  salary does.
- **Approving waits for the period's end,** in the company's calendar,
  before anything is worked out: `PERIOD_NOT_OVER`, with the first day it
  may be approved. Once it holds the month locks and the company's row
  (`FOR SHARE`, so the Payroll settings can't change until it's done), it
  reads the period again and goes by that one throughout, checked again,
  so a payday changed meanwhile is the one approved.
- **Settlements and debts** read the payday: what of the last month is
  already paid, and a debt's due date, the first payday on or after: the
  earliest of the months' paydays, as a payday changed for one month can
  come after the next month's. A settlement is carried by the run whose
  payday is on or after its due date, so one due on 1 December is
  November's when November is paid then.
  A leaver's attendance from the day after their leaving month's period
  to their last working day (overtime and a mission's allowance, less
  what's deducted) is counted in their settlement, kept on it as
  `attendanceAmount` and shown as its own line, "Attendance after
  payroll closed"; an owner's is none, as their pay is. The days before
  are their leaving month's payroll's. A day's attendance is known once
  it's over, so a contract whose last working day comes after the
  leaving month's close isn't ended before that day is over
  (`ATTENDANCE_NOT_OVER`, said under the date); ending it measures their
  days first, as the nightly job would. Nor while one of those days
  waits on a decision: a day incomplete or a departure to confirm, or
  overtime, a permission, a missing punch or a mission not yet decided
  (`ATTENDANCE_PENDING`, said under the date). Nothing settles them once
  the settlement is made. Days among them a later payroll already paid
  them for, approved before the end was recorded, are that payroll's: a
  day it froze, where it has their payslip, isn't counted again. One it
  froze without paying them (left out of it) is counted, its mission
  allowance as derived now, since freezing cleared it.
  The leaving month is the calendar month of the last working day, so a
  contract ending on the month's last day still counts the days after
  that month's close. Under the leaving month's lock and the next's, the
  settlement reads those days again, rebuilt, and is refused if they
  came to something else meanwhile (`ATTENDANCE_CHANGED`) or the close
  moved (`PAYROLL_PERIOD_CHANGED`). Then it freezes what it counted: it
  marks those days with itself (`AttendanceDay.lockedBySettlementId`, a
  column added on its own) and keeps the leaving month's close where it
  stood (its run's `periodEnd`), whether or not there were days after
  it. A marked day is never rebuilt, never counted by a payroll (someone
  taken back on isn't paid for it twice), nor marked again by the next
  month's approval; a change to it is refused as one to a month already
  paid; and a month with a contract settled in it keeps its attendance
  end, so Change payday changes only its payday.
  The list of check-ins to review leaves out only those a decision would
  refuse: a check-in's month is read by the period, as deciding it does,
  so one after an approved month's close, the next month's, is still
  there, and one on a day a settlement counted isn't. A punch beside a
  settled day is that day's only where its shift is, as the engine
  assigns it: someone taken back on the day after records their own day.
  The work calendar's, a schedule's and the attendance policy's changes
  go by the period too: refused where they reach a payroll month
  approved, so a company holiday after an approved month's close, the
  next month's, can still be added.
- **Change this month's payday** (`PUT /api/payroll/{year}/{month}/payday`,
  `payroll.approve`, with the step-up a high-risk action asks for): the
  date, and while the run is a draft the attendance's last day, each
  checked as above, the last day within the month's own calendar month,
  so a period touches two calendar months at most and a date is its own
  month's or the next's; written on the month's run, made if it has
  none, with an audit line. The date is no later than the month after next.
  An approved month's attendance stays as approved, whatever the
  settings say since; so does a draft's whose next month is approved,
  or with a contract ending in it settled. The Payroll page's view says
  which (`nextApproved`, `endSettled`, the latter by the same count of
  settlements as the change), so the dialog shows only Payday then, with
  a line saying why, and sends no attendance end to be refused.
  A draft's last day equal to the setting's close is kept as the
  setting (no `periodEnd`), so a later change of the setting still
  counts. It holds the month's run (`FOR UPDATE`) from reading its status
  to writing, so marking the month paid meanwhile waits for it, or comes
  first and it's refused (`RUN_PAID`).
- **The screens:** the Payroll settings card's two settings, their
  fields lined up at the top and one under another on phones (found in
  the flows: half the width, every choice was cut short); the Payroll
  page's payday line, saying when it was changed for the month, with
  Change payday and Approve greyed with its date; Change payday's
  refusals under their field, with the focus there; the payslip's
  attendance line.

### 7.11 Clearer words on Exceptions (Done, #430, merged on 27 November)

Asked on 2026-11-27: Attendance's Exceptions tab names its two decisions
"Excuse" and "Accept", which don't say what they do. In Arabic both start
with قبول: «قبول العذر» and «قبول».

- **What they do,** on Late / left early, Absent and Departure to confirm:
  - **Excuse** asks why, then nothing of it is deducted, and it doesn't
    count as one of the policy's times, so a later lateness is counted as
    one fewer.
  - **Accept** keeps what the policy deducts, none when it's a free time,
    and it counts as one of the times. On Departure to confirm, it
    confirms the early leave, which the policy then deducts.
- **The words,** for what they do, which stays as it is (decided on 27
  November):

  | Where | Now | Proposed |
  |---|---|---|
  | The first button | Excuse, «قبول العذر» | Don't deduct, «إعفاء من الخصم» |
  | The second button | Accept, «قبول» | Deduct per policy, «خصم حسب السياسة» |
  | Its dialog's title | Excuse | Don't deduct |
  | Once done | Excused, Accepted | Not deducted, Deducted per policy |
  | On Decided and in the audit log | Excused, Accepted as charged | Not deducted, Deducted per policy |
  | Punch missing's button | Accept as it is, «قبول اليوم كما هو» | Present, no deduction, «حضور بدون خصم» |

  - The dialog's line: "Not deducted, and not counted as one of the
    policy's times. Say why; it's kept with the day and in the audit
    log."
  - The tab's line: "Only what needs a decision: don't deduct it, saying
    why, or deduct it per policy. Either way it leaves the list, and
    every decision can be undone while the month's payroll is open."
  - Arabic in the same way, gender-neutral: «إعفاء من الخصم مع ذكر السبب،
    أو الخصم حسب السياسة».
- **Words and their tests only,** before 10a, in the same PR (§7.8).

### 7.12 Payroll deductions (Done, #440, #442, #456 and #491, merged 28 November to 10 December)

Talked through with the owner on 2026-11-27, from the law's limit on
installments (§7.9).

1. **Today's salaries are net:** the amounts entered in Nizmo are what
   people take home, before Nizmo's own deductions and additions.
2. **Decided:**
   - Company Settings, in the Payroll settings card, gets Income tax and
     Social insurance, each a percentage, 0 unless changed.
   - And more deductions, as many as wanted, each with a name and either
     a fixed amount or a percentage.
   - With them all 0, as every company starts, nothing on a payslip
     changes. A company can later enter gross salaries and set the
     percentages, and each deduction shows on the payslip as a line of
     its own.
   - The net after all of them is what a salary advance's installment
     limit is worked out on (§7.5).
   - **For a person** (the owner, 27 November): an employee's page lists
     each of the company's deductions, with As the company, Their own
     rate (or amount), or Not applied, for someone not insured yet, a
     part-timer insured through another job, someone past the insurance
     age or a foreign worker under another scheme. Owners have no payslip
     (§7.3), so none of this touches them.
3. **Decided (the owner, 27 November):**
   - The percentages are of the month's pay before them: the salary with
     its additions and Nizmo's deductions.
   - A flat percentage each does for now, with each person's own rate
     where it's set. Income tax's brackets, and social insurance's insured
     wage with its floor and ceiling, come later, in a PR of their own.
   - The law's 25% limit on all debts together (§7.9) is a company
     setting, 25% unless changed. It's checked when a salary advance is
     asked for, counting the person's other debts, and blocked or warned
     of by the same setting as an installment's limit. The Payroll page
     also warns of a month over it. There's still no cap at payroll.
   - **A contract's final settlement takes them too, by the days worked**
     (the owner, 29 November): what a payslip would take for those days,
     so a leaver isn't paid more than a payslip would pay. Step 9c below.
4. **How it's built (planned), in steps of their own:**
   - **9a, the company's (#440, merged on 28 November):** a card of its own,
     Payroll deductions, on the Payroll tab (`DESIGN.md` §5.5), under
     Payroll settings rather than inside it, as its deductions are a list.
     - A table of the company's deductions, one row each, with RLS:
       Income tax and Social insurance, kept by what they are, and the
       others by their names, each a percentage or a fixed amount, in the
       card's order, 10 more at most.
     - Saved through a route of its own, which asks what the Payroll tab's
       fields ask: the tab shown to them, and Change company settings to
       save. Each save is in the audit log.
     - Payroll works them out on each month not approved yet, after
       Nizmo's own deductions and before a debt's recovery, each line with
       where it came from, so the Payroll page and the payslip say Income
       tax and Social insurance in their language. An approved month keeps
       the deductions it was approved with, stored with it, so the Payroll
       page shows it as its payslips do, whatever's changed since.
     - With none set, as every company starts, no payslip changes.
     - A save while a month is being approved waits for the approval, as
       both hold the company's row, so the deductions an approval keeps are
       the ones its payslips took.
     - The payslip names attendance's lines in its language too, as the
       Payroll page already did, by the same rule as income tax's.
     - The card keeps what's typed while a save is on its way, the new
       deductions taking the ids they were saved with, and, opened from a
       cached copy, shows what's been saved since while nothing's typed
       (Codex review on #440).
   - **9b, for a person (#442, merged on 28 November):** each of the
     company's deductions on an employee's page, As the company, Their own
     rate (or amount), or Not applied, changed with Change salaries and
     seen with See salaries (`DESIGN.md` §5.5, A person's payroll
     deductions).
     - A table of what's set for a person, one row for each deduction
       that isn't as the company: their own figure, or not applied. As the
       company is no row. With RLS, and gone with the person or the
       deduction.
     - Shown wherever their salary is (`lib/profile-access.ts`): to
       whoever sees salaries over them, their team's or the company's, and
       on one's own, where the company's package has Payroll; never an
       Admin's. Changed by whoever may change their salary, never their
       own, asking for the code as a salary change does.
     - Saved through a route of its own, the card as a whole. Its own
       figure is the deduction's kind, a percentage 0 to 100 or an amount
       0 or more, by the 9a card's rules. A save made while the company's
       deductions changed (one added, removed or taken another way) is
       refused, and the card shows them as they are now.
     - One save at a time for a company, with the company's card and an
       approval, by the same lock on the company's row, so an approval
       keeps the people's figures its payslips took.
     - Payroll takes each person's in the company's place, and leaves out
       one not applied. An approved month keeps each person's as they
       were approved with, stored with it, as it keeps the company's.
     - The company's card, changing how one of its own is taken, puts
       anyone with their own figure for it back on the company's; anyone
       it's not applied to stays so.
     - Each save is in the audit log, on the person.
   - **Deduction refinements, in a PR of their own:** the existing Payroll
     deductions card accepts optional monthly marginal tax brackets and
     insured wage limits in the company's own currency. Existing flat
     rates remain the starting point for every company. The company
     enters its own bands and limits. The calculation uses the existing
     pre-deduction pay basis and employee overrides. Approved months
     keep the rules saved with them. Final settlements prorate monthly
     thresholds and bounds by days worked, using the full thresholds
     and bounds for attendance-only carryover.
   - **With salary advances (§7.5):** the 25% limit's setting, its check
     when one's asked for, and the Payroll page's warning, as the debts it
     counts arrive with them.
   - **9c, a contract's final settlement** (decided by the owner on 29
     November; built in one PR, `DESIGN.md` first, waiting to merge): the
     settlement takes the payroll deductions a payslip would, by the days
     worked. Before it, it took none, so it paid a leaver more than a
     payslip would.
     Where the month's payslip was already paid, it also sets the pay for
     the days worked before deductions against what the payslip paid
     after them, so the deductions taken come back as owed to them.
     - **On the pay for the days it pays,** the attendance after the
       leaving month's close included, as a payslip's are on the month's
       pay before them:
       - each percentage of that pay;
       - each fixed amount by the days worked, as the salary is: its
         month's amount for the days worked out of the month's days;
       - the person's own figure where they have one, and none where
         it's not applied to them (9b).
     - **Never more than that pay:** a deduction isn't a debt, so it takes
       the pay to 0 at most, as on a payslip.
     - **Like with like:** where the month's payslip was already paid,
       what it paid, after its deductions, is set against the pay for the
       days worked after theirs. Where nothing can be read and the month
       is taken as paid, it's taken as paid after its deductions too.
     - **Then the debts, then the salary advances,** from what's left, as
       now.
     - **Kept with the settlement:** each deduction it took, named and with
       its figure, so one changed later doesn't restate it; a column only
       added, in a migration of its own. End contract's figures, the
       statement and its email show them, each named as the payslip names
       it.
     - **As the month was approved with,** where its payroll was
       approved: the deductions kept with the run, so what a paid payslip
       took and what the settlement takes are alike. Otherwise as they
       are now.
     - **Changed while End contract was open,** ending is refused and
       worked out again ("The payroll deductions changed…"): End contract
       sends what they came to as it showed them, and they're read again
       holding the company, as saving them holds it, after the months'
       locks and before the person's row, as a month's approval holds
       them, and compared with it.
     - **None for an owner that month** (§7.3), nor where the package has
       no Payroll: there's no salary to take them from.
     - **Settlements already made stay as they are.** None had been made
       in production by 29 November, and no company had a deduction set.

### 7.13 A salary change's payroll (Done, #437, merged on 27 November)

Found on 2026-11-27 from a November payslip whose salary was split at day
22 into the salary and 0.

1. **The bug:** an account made without a salary is given a starting
   salary of 0, dated the day it was made. A salary set later is dated the
   1st of the month, before it, so the 0 still won from its own day. Two
   people's November payslips, both drafts, paid days at 0: one from day
   22, one for every day of their contract.
2. **Decided (the owner, 27 November):**
   - Changing someone's salary asks which payroll it's for: this month's,
     from its 1st, or next month's, from its 1st. Neither is picked for
     them. The server already took the answer; no screen asked it.
   - The salary set last is theirs from the 1st of the month it's for: a
     salary recorded before it and dated later gives way to it, for
     payslips and for pricing attendance. A starting salary entered before
     it goes, and so does one set before it for next month, so setting
     this month's after next month's replaces both, as their page, which
     shows the salary set last, says. The two payslips are put right by
     Recalculate, with no data changed. In production, on 27 November, the
     only salaries this changes are those two people's, in November, a
     draft.
   - With this month's payroll approved, the new salary can only be next
     month's: asked for this month's, the server refuses it
     (`PAYROLL_MONTH_LOCKED`), said under the choice. The refusal is in
     the same transaction as the rest of the save, under the month's
     lock, so nothing on the page is saved (Codex review on #437).
   - The choice is for the months it names: the page sends the month its
     choice was shown for. Saved after the 1st, the month it named is
     still saved where it's this month or next; one that's past is
     refused (`SALARY_MONTH_PASSED`), and the page names the new months
     with neither picked (Codex review on #437).
3. One PR, before payroll deductions (§7.8): #437, merged on 27
   November. November's payroll was recalculated by the owner, with
   Recalculate on the Payroll page, before approving it (said on 29
   November).

### 7.14 Handing an obligation in (Done, #438, merged on 27 November)

Found on 2026-11-27 from an obligation's page that a Team Leader was
assigned to: it had no Your submission, so they couldn't hand it in.

1. **The bug:** the page offered Your submission only to people who don't
   see others' obligations. Anyone who does, a Team Leader or an Admin,
   given one couldn't hand it in from its page, though the server takes it
   from whoever it's assigned to. In the other companies, the people given
   obligations were employees, so it didn't show.
2. **Decided (the owner, 27 November):**
   - Your submission is for whoever it's assigned to, whatever their role.
   - A Team Leader on it keeps deciding it, as their team's. Someone who
     decides obligations company-wide still doesn't decide their own.
3. One PR, after #437: #438, merged on 27 November.

### 7.15 Who approves what (Done, #439, merged on 27 November)

On 2026-11-27 the owner asked for a permission to review and approve tasks
and one for obligations, and to go over anything approved or accepted
without its own.

1. Tasks have Review submitted tasks, and obligations Approve or reject
   obligations, each for the team or the whole company. Leave, profile
   changes, the Requests page, payroll, overtime, permission hours,
   missions, phones, face photos and waiving a debt each have their own.
2. **Kept as they are (the owner, 27 November):**
   - Correct attendance also decides missing punches and flagged punches,
     and excuses a day.
   - Prepare payroll also resolves a payroll discrepancy.
3. **Decided (the owner, 27 November):** access reviews get their own
   permission, instead of Assign roles: seeing the company's reviews,
   answering them, and being told when one opens. Asking for a change
   still sends a role change request to the Super Admin. Every role with
   Assign roles today gets it too, so nothing changes until it's
   unticked. One PR, after §7.14's; `ROLES_PLAN.md` §6.14 says who
   answers.
4. **How (#439, merged on 27 November):** `employees.review_access`, Answer access
   reviews, code 95, in Employees beside Assign roles, for the whole
   company, with See employees.
   - It's asked where Assign roles was: the company's reviews, answering a
     line, and who's told when one opens. Asking for a change files the
     Super Admin's role change request for whoever answers, without
     Assign roles.
   - Roles and access, in the side bar, for whoever holds either; each tab
     for whoever holds its own.
   - A migration gives it to every role and role template holding Assign
     roles, at the company's scope, and their holders reload their grants
     once. The built-in Admin has it from then on.
   - Not one of the permissions an access review asks about: those stay
     salaries, payroll approval and role assignment.

### 7.16 A Team Leader's obligations (Done, #441, merged on 28 November)

On 2026-11-28 the owner asked for the Obligations list to be as the Tasks
list is for a Team Leader: My obligations, and their team's.

1. **What:** two tabs on the Obligations list for whoever sees the team's
   obligations, a Team Leader, as Tasks has (`DESIGN.md` §5.5, A Team
   Leader's obligations). My obligations, the ones assigned to them,
   first and opened by default; My team's obligations, the ones assigned
   to someone on their team. The tabs keep the filters picked.
2. **Who:** only the team's scope of See obligations has the tabs. An
   employee sees their own, as now; an Admin, the company's; the Super
   Admin, every company's.
3. **The rule is the page's,** not the tab's: an address asking for the
   team's tab from someone without the team's scope still shows their own,
   as Tasks does.
4. **A notification** about one of the team's opens the team's tab, with
   it picked out; one about their own opens My obligations. Tasks had the
   same gap (its notifications opened My tasks), fixed by §7.17.
5. **The same columns on both tabs:** who each is assigned to. My tasks
   shows who gave each instead, but a repeating obligation's next one has
   nobody recorded as having given it, so the column would be empty or
   wrong for those.
6. One PR, after #440: #441, merged on 28 November.

### 7.17 A Team Leader's task notifications (Done, #443, merged on 28 November)

On 2026-11-28 the owner asked for the gap §7.16 left to be fixed: a
notification about a team member's task opened My tasks, where the task
isn't, rather than My team's tasks.

1. **What:** a notification's link already carries the task
   (`/dashboard/tasks?highlight=…`). The Tasks page, for a Team Leader
   with no tab asked for, looks it up: one of the team's, not their own,
   opens My team's tasks, with it picked out (`DESIGN.md` §5.5, A Team
   Leader's task notifications). Their own, or one shared with someone on
   the team, opens My tasks, as now.
2. **The lookup** is the one Obligations has (#441): the task by its id,
   in their company, assigned to someone on their team, and not to them.
   Nothing about the task is shown that the team's tab doesn't show.
3. **Who:** only the team's scope of See tasks is looked up for. A tab
   asked for in the address is kept. An employee's, an Admin's and the
   Super Admin's lists are as they are.
4. One PR, after #442: #443, merged on 28 November.

### 7.18 Hiding what's left of permission hours (Done, #446, merged on 28 November)

On 2026-11-28 the owner asked for a switch in Company Settings to hide the
Attendance page's Permission left tile, and chose to hide what's left
everywhere it's shown, not only there.

1. **What:** a company's one switch, Show each person what's left, on
   the Attendance tab under Attendance policy (`DESIGN.md` §5.5,
   Permission hours left). On unless changed, so nothing changes until a
   company turns it off.
2. **Off,** what's left of one's own permission hours isn't shown, and
   the server doesn't send it: the Attendance page's tile, the Requests
   page's Permission hours, the sentence when asking for permission, and
   the check-in page's late arrival. Asking for more than is left is
   still refused, with why. The limits themselves, the policy's, stay as
   they are.
3. **Who:** whoever may change the Attendance tab's settings, as its
   other switches. A column on the company, saved with the tab's fields,
   and each change in the audit log.
4. One PR, before salary advances' step 3: #446.

### 7.19 A company's first policy and schedule from the month's first day (Done, #447, merged on 28 November)

On 2026-11-28 the owner showed the Attendance page's days of 1 to 19
November reading No schedule, and "no policy yet, measured only". The
company had set up its attendance policy and both schedules on 20
November, from that day, while its people's schedules were from 1
November. So until the 20th there were no hours to measure against, and
the days from the 20th were measured as they should be.

1. **That company:** the owner chose to measure and charge 1 to 19
   November too. With the owner's go-ahead, the policy, both schedules'
   hours and the default schedule were moved on production from 20 to 1
   November, four dates and nothing else. The owner recalculates
   November's attendance, then its payroll draft. The app couldn't do it:
   Make default isn't offered for the schedule that's already the
   default.
2. **From now on** (`DESIGN.md` §5.5, From when, for the policy and the
   schedules): a company's first policy and its first schedule suggest
   the first day of the payroll month today is in, by when payroll
   closes, not today, so setting up mid-month measures the whole month.
   Where that month's payroll is already approved, the next month's
   first day. It can still be changed in the dialog. Later changes keep
   suggesting the first of next month, and another new schedule today,
   as now.
   - The suggestion is worked out on the server, as the month's close
     is, and sent with the policy and with the calendar's schedules.
   - The first schedule becomes the default from its date, as now, so
     the default starts on the month's first day too.
3. One PR, after #446: #447.

### 7.20 Permission hours' calendar offers only what may be asked for (Done, #448, merged on 28 November)

The owner, 28 November: "We agreed before that we can make a request
since the first day of the payroll and now I can select a past date but
when I continue I get a block so make a full check on it."

- **What was found** (read-only, on the live database and its logs): the
  live company's attendance policy was saved before 4b's choice existed,
  so it read as before, or up to 24 hours after. Its calendar offered
  every day, and asking for a day more than 24 hours back was refused as
  too late (`PERMISSION_TOO_LATE`, three times in the hour before). Day
  off, missions and missing punches offer what they accept.
- **The live policy:** at the owner's choice (28 November), its version
  from 1 November was set to any day directly in the live database, so
  permission hours may be asked for within day off's days. It has no line
  in the audit log or the policy's history, the owner's choice too.
- **The calendar** (`DESIGN.md` §5.5, Asking for permission hours), so
  nothing it offers is refused for its day:
  1. Before, or up to some hours after: the days from the date those
     hours reach back to (today, with none), or the day before where its
     shift ends after midnight, with no last day, and from the first day
     not in a month whose payroll is approved. Each day's hours after
     are the policy's in force on it, as asking reads them; going back
     from today, it stops at the first day too late (Codex's review of
     #448). The hint says how long
     after; hours ended longer ago are refused under To, in those words.
  2. Any day: no earlier than the company's first attendance policy, as
     there are no permission hours before it.
  3. On Attendance, a day's Ask for permission only on a day the
     calendar offers.
- **Every request from the payroll month's first day** (the owner, 28
  November: "I want all these requests ... from the first day of the
  current payroll, which is currently from 1 Nov to the end of
  November"). Chosen with it: last month's days stay open until last
  month's payroll is approved ("Last month until approved"), and missions
  lose their days back ("Replace it"). `DESIGN.md` §5.5, How far back a
  request may be asked for.
  4. One rule (`requestDaysBasis`): the first day of the payroll month
     today is in, by when payroll closes, or of last month's until last
     month's payroll is approved or paid, its draft saved or not (on the
     1st, before anyone opens last month's payroll, a punch missed on its
     last day can still be reported); never in an approved or paid
     month's period, and never before the company's first attendance
     policy once it's in force (§7.19), so the live company's is 1
     November today. Day off, permission hours any day, missions and
     missing punches all start on it; around the day starts no earlier.
     How far ahead is each one's own, as before.
  5. Missions: the policy's days back goes, from the schema, the dialog,
     the card and the words. A version saved with it still reads, as the
     field is dropped when read.
  6. A missing punch before that day is refused with
     `MISSING_PUNCH_OUT_OF_RANGE` and the days, said under the date; its
     form's calendar offers only them, from the day's balance
     (`requestsFrom`, which Attendance already reads); on Attendance,
     Report a missing punch shows only where the day its form opens on is
     one of them (the next day, for a night shift's punch out).
  7. The policy's choice reads "Any day, from the payroll month to a
     month ahead", in both languages.
- One PR, before salary advances' step 3a: #448. Step 3a becomes #449.

### 7.21 Deleting a location (Done, #450, merged on 28 November)

The owner, 28 November, showing two shared locations on the Locations
page: "I want to add option delete for this location". Today a location
can only be archived.

1. **What:** Delete in a location's row menu, last, in the danger
   colour, for a location no task has used: beside Archive, or beside
   Restore once it's archived (`DESIGN.md` §5.5, Row menu). It asks
   first, as it can't be undone, and says so once it's done. On the
   Locations page and each client's page alike.
2. **Not for one a task has used:** it's archived, as before, so its
   tasks keep their location, its checks and the Tasks and Costs pages'
   filter by it. A client's HQ is neither archived nor deleted, as before.
   On the live database (read-only, 28 November), no task uses any of
   the locations that aren't archived, so each of the four shared ones
   may be deleted.
3. **Who:** whoever may delete locations, a permission of its own,
   locations.delete (Delete locations), beside locations.archive. The
   owner, asked whether it should be: "Get its own as the archive and
   delete are separate things". Each menu item is for whoever holds its
   own: holding only one, the other isn't offered, and the server asks
   for it.
   - Its migration gives it to every role and role template holding
     locations.archive, the built-in Admin among them, so whoever could
     archive locations can still delete them until it's unticked. The
     roles it changes reload once.
   - locations.archive keeps its name, Archive and restore locations.
   - Not high-risk, as clients.delete isn't: only a location nothing
     uses is deleted.
4. **The server checks it again,** holding the location's row: a task
   added at it meanwhile keeps it, and it's refused with why, in the
   page's language. A task added at it while it's being deleted waits,
   then is told the location isn't there any more, never left without
   one. Each deletion is in the audit log, with the location as it was.
5. One PR: #450.

### 7.22 A location's check radius, only in its own form (Done, #450, merged on 28 November)

The owner, 28 November, on the Super Admin's Location verification (30
m) beside a location's "100 m": the Locations page said "70 m
(default)" for a location with none of its own, though its check used
the system's 30 m. The owner: "yes and also I want to hide that number
from everywhere and only show it to the user that is creating a location
or editing the location", showing the Edit location form.

1. **The default is the system's distance**, as the check uses it: in
   the form's hint ("Left empty, it's 30 m"), its placeholder, and the
   circle on its map while it's empty. The fixed 70 goes.
2. **Shown only in the location's own form,** Add location and Edit
   location, wherever it opens (the Locations page, a client's page, or
   "+ New location" from a task): `DESIGN.md` §5.3, A place on the map.
   - Not in the lists of locations, on the Locations page or a client's
     page: their Check radius goes.
   - Not in a client's form: its HQ is its name and pin alone, with no
     circle. A new client's HQ takes the default; editing a client keeps
     its HQ's radius as it is.
   - Not in what the server sends to anyone who may not change
     locations: a location's radius only to whoever may edit locations,
     and the default only to whoever may add or edit them.
3. The Super Admin's Location verification stays where it is: it's the
   setting itself.
4. With §7.21, in #450.

### 7.23 Exit preview that always ends (Done, #451, merged on 28 November)

The owner, 28 November: "some times when I preview a role I get stuck
like this that I can not exit the preview", and, once the cause was
found, "Start Exit preview fix first".

**The cause:** the sign-in library (next-auth) checks the session in the
background every 5 minutes. When a check fails, as on a phone waking
with no network yet, the page's copy of the session is left empty and
the checks stop. Its `update()` then does nothing: it sends nothing and
says nothing. Exit preview called it without looking at what came back,
so the preview stayed on, the note stayed, and the button kept working
on every page until a reload. On the live database (read-only), 21 of
the 24 previews started since 28 September were ended with the button.

1. **Exit preview sends the change itself,** not through `update()`, so
   the page's copy of the session doesn't matter: the form's token, then
   the session's own route, as `update()` does. It looks at the session
   that comes back, and only once it has no preview does the whole page
   load again, at the company's settings, so every screen and the note
   read the Super Admin's own session. Until then the button is shown
   working.
2. **When it can't:** the server not reached, or the session coming back
   with the preview still on, the button stops working and a toast says
   "Couldn't end the preview. Try again." The note stays, as the preview
   does, and it can be pressed again (`DESIGN.md` §5.5).
3. **Starting a preview** from the company's roles does the same, as it
   called `update()` too: it already said when it failed, but could
   never start one until a reload. Once started, the whole page loads
   again, onto the dashboard.
4. **The server ends it first:** the preview is cleared before the
   audit line is written, and a line that can't be written is logged
   to the server's log rather than keeping the preview on.
5. The other places that refresh the session (two-step sign-in, a
   confirmed email, one's photo and name) keep `update()`: what they
   change is saved either way, and only the page's copy waits for a
   reload. Not here.
6. **No second question on the way** (Codex's review on #451): once the
   server has started or ended the preview, the page loads again past
   the browser's own question about unsaved edits. Starting one from the
   company's roles with edits on another card asks first, in the page;
   asked again by the browser, staying would have kept a page with no
   note while the preview was on. And nothing can be saved in a preview,
   so its edits have nothing to keep. When the server doesn't start or
   end it, nothing changes: the page stays, and so does every question.
7. One PR, after #450.

### 7.24 A task's check-in as the day's first fingerprint (Done, #484, #487 and #509, merged 5 to 10 December)

The owner, 28 November, brainstorming: "For locations sent in the tasks
when a user check in, if the location is auto marked correct, I want to
check if that user has a fingerprint of that day then nothing happens if
not then the time of that check in will act as the first fingerprint of
that day and the attendance policy will be applied if the location is
wrong then nothing happens as he did not reach that place correctly and
when submitted and the reviewer sees it and mark that location correct
then the checking we discussed will be applied", and "this feature will
be enabled or disabled in the company settings".

**The idea:** a location sent from a task, once it's Correct, either
automatically or marked by its reviewer, counts as the day's first
fingerprint when that day has no other. Then the attendance policy reads
the day as it reads any other. (Since widened by the owner: every Correct
one counts as a fingerprint, see the decisions below.) A Wrong location does nothing. A switch
in the company's settings turns it on or off.

**What's there already:**
- The phone sends a task's location the moment it's taken (the task is
  saved as a draft then), so its time is the arrival, not the submission.
- The automatic check has three results: Correct, Wrong, and a third
  when the phone's position isn't precise enough to tell, left to the
  reviewer.
- A day with one punch is read as incomplete, with no check-out, and its
  lateness is still counted (`lib/attendance/engine.ts`).
- Punches already say where they came from: a terminal, a file, the
  phone app, or by hand.

**Suggested:**
1. **Decided when the day is read, not at the check-in.** A fingerprint
   can arrive late: a terminal offline for a while, or a file brought in
   the next day. Checked at the check-in, a 10:00 task check-in would
   stand as the first fingerprint, and a terminal's 8:00 arriving after
   it would make a day of 8:00 to 10:00. Kept as a punch of its own kind,
   from a task, and read with the day's other punches whenever the day
   is read, the order things arrive in doesn't matter.
2. **The third result** counts as Wrong until its reviewer marks it
   Correct.
3. **Marked again, undone:** a reviewer can change a location's mark at
   any time. From Correct to Wrong, its punch is withdrawn and the day
   read again.
4. **Its own time:** always the time the location was taken, never the
   time it was marked.
5. **Several in a day:** the earliest Correct one (since decided: each
   counts as a fingerprint, see below).
6. **The switch kept on the punch:** whether it was on when the location
   was taken, so turning it off later doesn't change past days when
   they're recalculated.
7. **Said where it came from:** the attendance day shows "Task check-in"
   and the task's name; the audit log records who marked the location
   Correct; and the task tells its employee that the check-in counted as
   their attendance, at what time.
8. **Not for owners** (§7.3), or anyone attendance doesn't count.

**Decided by the owner (1 December):**
1. **The check-out:** yes. On a day with no other punch, the earliest
   Correct task check-in is the first fingerprint and the latest is the
   check-out. With only one, the day stays incomplete, and the policy's
   rule for a missing check-out applies.
   **Then, the same day (the owner, 1 December):** every Correct task
   check-in counts as a fingerprint, with the device's or without them:
   the day's check-in is the earliest of them all and its check-out the
   latest, and those between are mid-day punches. So a device's 11:00 and
   15:00 with task check-ins at 9:00 and 19:00 read 9:00 to 19:00. They
   count toward overtime as any fingerprint does.
2. **A closed payroll month:** approving a month's payroll waits, as it
   does for attendance days not settled, while any day with no punch has a
   task check-in still waiting for its reviewer: its task not reviewed yet,
   or its location left to the reviewer by the automatic check. So does
   any day with a task check-in waiting before its first punch or after
   its last, as marking it could move the day's check-in or check-out.
   Marked Correct, it counts; marked Wrong, the day is read from its other
   punches, and a day with none, or one, is settled as now, by a deduction
   or an excuse. A check-in already marked, or one waiting between the
   day's first and last punches, doesn't hold approval up. Once the month is
   approved, nothing changes it, as now.
3. **Who may mark it Correct:** the task's reviewer, as now; the audit log
   records who.
4. **A day off, a holiday, approved leave or a mission that day:** the task
   check-in doesn't count; the day stays as it is.
5. **The automatic location check turned off:** as meant. Nothing is
   Correct on its own then, so a task check-in counts only once its
   reviewer marks it Correct.
6. **Who it's for:** everyone whose attendance counts, by the company's
   switch; not owners (§7.3).
7. **Lateness:** read as any fingerprint, so a 10:00 task check-in with a
   9:00 start is an hour late; the day can still be excused.

**Steps:** DESIGN.md first (the switch, the day's "Task check-in", what
blocks approving), then the plan's steps, then code, each with its tests
first, a control for each rule, the flows on a scratch database and the web
audit.

#### How it's built

**What's there (read on 1 December):**
- A task's sent locations aren't a table of their own: each is a
  `LOCATION_ADDED` entry in the task's `comments`, with its time, its fix,
  who sent it, and its mark (`CORRECT`, `WRONG`, or `UNVERIFIED` when the
  phone's position can't tell). The automatic check marks it as it's sent,
  and marks it again whenever the task's place changes, unless a reviewer
  marked it by hand.
- Marking one by hand (`TaskService.verifyLocation`) changes the entry and
  nothing else: no audit log, nothing else is told.
- Approving payroll already waits for days to settle (`DAYS_TO_SETTLE`,
  `lib/services/payroll-run.service.ts`), each kind with its own list.

**The design:**
1. **A punch of its own kind.** A new punch source, Task check-in
   (`TASK`), added to `PunchSource`, an additive migration. Each location
   sent from a task, while the company's switch is on and the sender's
   attendance counts, becomes one punch: its time the time it was taken,
   its key the task and the entry's time, so sending it twice keeps one.
   It mirrors the location's mark: Correct counts, Wrong never does, and
   one waiting for its reviewer waits.
2. **Read as any fingerprint.** The day's reading
   (`lib/attendance/engine.ts`) takes Correct task punches with the day's
   other punches, so its check-in is the earliest of them all and its
   check-out the latest, and the policy reads the day as any other:
   lateness, leaving early and overtime included. They're left out only on
   a day off, a holiday, approved leave or a mission.
3. **Kept in step with the mark.** Wherever an entry's mark changes, its
   punch changes with it, in the same transaction: sent, marked by hand,
   or marked again as the task's place changes. Then the day is read
   again, unless its payroll month is frozen or approved: there nothing
   changes, as now.
4. **The switch,** Task check-ins count as attendance, on the
   Attendance tab of Company settings, off unless turned on, with a line
   on what it does. Whether it was on is kept on the punch: a punch is
   made only while it's on, so turning it off later changes no past day.
5. **Approving waits.** A task check-in still waiting for its reviewer
   before the day's first punch or after its last, which marking could
   move, makes its day a day to settle, a kind of
   its own on the list approving shows, each naming the person, the day
   and the task, linked to it.
6. **Said where it came from:**
   - the attendance day shows "Task check-in" and the task's name, linked;
   - marking a location by hand writes the audit log: who, which task,
     from what to what;
   - the person is told, once their check-in counts: "Your check-in on
     {task} counted as your attendance on {day}, at {time}."
7. **Not for owners** (§7.3), or anyone whose attendance doesn't count:
   no punch is made for them.

**Steps,** two PRs, each with its tests first, a control for each rule,
the flows on a scratch database with made-up people, and the web audit:
1. **24a, the punch and the day:** DESIGN.md (the switch, the day's
   "Task check-in", the list approving shows); the migration (the punch
   source, the switch); punches made, changed and withdrawn with the
   mark; the day's reading; the switch on the Attendance tab; the day
   showing where its punch came from.
2. **24b, approving and who's told:** the days to settle approving waits
   for; the audit log on marking; the person told; the Requests page
   unchanged.

**Before §7.35 (the owner's word, 3 December):** a check-in marked Correct
by itself counts, as above; it isn't held back for a reviewer to confirm
by hand while §7.35 waits. The owner knows coordinates sent by hand can
pass until then.

#### How 24a is built

- **The data,** one additive migration: `TASK` added to `PunchSource`;
  `AttendancePunch.taskId`, the task it came from (set to nothing if the
  task row goes, its punches withdrawn first); `Company.taskCheckInsCount`,
  off unless turned on, in the Attendance tab's fields.
- **The stamp on the location:** a location sent while the switch is on,
  by someone in a company with attendance who isn't an owner that month,
  gets `attendance: true` on its entry in the task's `comments`. Only a
  stamped entry ever becomes a punch, so turning the switch off, or on,
  changes no location sent before.
- **One step keeps a task's punches in step with its entries**
  (`lib/services/task-check-in.ts`, `syncTaskCheckIns(tx, task)`), called
  in the same transaction wherever entries change: one sent, marked by
  hand (`verifyLocation`), marked again as the task's place changes, taken
  off the task, and the task deleted (with no entries). For each stamped
  entry, its punch, keyed `<taskId>:<the entry's time>`: Accepted while
  Correct, Not counted (`REJECTED`) otherwise, made the first time it's
  Correct. A punch whose entry is gone is withdrawn. Each punch's months
  are locked as a punch added by hand's are, and one in a month whose
  payroll is approved or paid, or on a day a final settlement counted, is
  left as it is. The days changed are read again once it commits.
- **The day's reading:** `EnginePunch` says it's a task's; `measureDay`
  leaves those out on a rest day, a holiday, leave or a mission, and reads
  them as any other punch on a working day.
- **The switch:** `TaskCheckInsCard` on the Attendance tab, as
  `PermissionLeftCard`, saved through the company settings route, the
  audit log on the company.
- **The punch list:** a task's punch says Task check-in and the task's
  title, a link to it, and its own note while it's Not counted.

#### How 24b is built

- **Approving waits:** a stamped location without a decision is matched to
  its attendance shift, using the same calendar and punch boundaries as
  payroll. When it can change either end of the day, payroll lists the
  employee, date and a link to the task. The scan window applies, so a
  candidate near the last scan waits only if it would move the departure.
  Approval checks again under its
  attendance locks. No payroll or attendance history is rewritten to list
  these locations. The Requests page and its existing warnings are unchanged.
- **Marking by hand:** write the actor, task, location timestamp, and both
  marks to the audit log in the same transaction as the change. Keep the
  reviewer's decision if the task's place is measured again.
- **Telling the employee:** when an accepted punch counts for attendance,
  send one translated bell notice for that location, including the task and
  its original date and time. Locked, ineligible and already notified
  check-ins produce no notice.
- **Delivery (6 December):** Codex owns 24b in Cloud. Claude retains the
  separate Clients permission investigation. 24b goes through its own PR
  and preview. CI, Codex review and Vercel review precede owner approval to
  merge.

### 7.25 A cost with no task (Done, #460 to #462, #465, #512 and #513, merged 30 November to 10 December)

The owner, 29 November, brainstorming: "i want to add a feature that a
user can add a cost that is not connected to any client with a button in
the cost page". Today every cost is a task's: it's added on the task, and
checked when the task is reviewed.

**Decided by the owner (29 November):**
- **Add cost,** a button on the Costs page, for a cost with no task and
  no client. Kept on its own, not with a task's costs: it's never linked
  to a task, then or later.
- **A person's own money,** spent and to be paid back. The company's own
  bills, such as rent, are added the same way by whoever paid them, and
  they're paid back (the owner, 29 November: "it might be company's own
  bills but if it is that then it will be added normally", and then "a":
  someone paid it with their own money). A bill the company paid itself,
  with nobody owed, isn't one of these.
- **Who adds one:** whoever spent it, for themselves; and whoever pays
  expenses, for someone else, who is then the one paid back. Add cost asks
  who it's for only of those who may add one for someone else, with
  themselves picked first. (For a while it read "for oneself only"; the
  owner took that back the same day: "things mixed up for this you can
  cancel this answer".)
- **What it asks:** the amount, the date, what it was for, and the
  receipt.
- **Approved first:** waiting for approval, then approved or rejected,
  then paid. A task's costs are checked when the task is reviewed; these
  are checked on their own, so nobody adds one and simply expects the
  money back.
- **Paid back:** from their custody, part or all of it, as a task's costs
  can be; in cash; or on the next payslip.
- **A receipt above an amount, if the company wants it:** in Company
  settings, a switch, "Ask for receipts", off as it starts. Turned on, "A
  receipt is needed from: ___" applies: under it, none is needed; at it or
  over it, Send for approval waits until a photo or a PDF of the receipt is
  attached, and says so under the field. 0 is for every cost. Whoever
  approves it sees the receipt beside it. (The owner: "i want this to be
  optional and if enabled then this is applied".)
- **Seeing one's own:** a permission of its own opens the Costs page with
  only their own costs on it.

**Agreed by the owner too (29 November), from the suggestions:**
1. **On one's own costs page:** their task costs too, not only these, as
   both are theirs.
2. **Where:** a tab of its own in the Costs page's lists, Expenses, beside
   Employee costs, Charged to clients and Custody.
3. **The permissions,** each in the role editor's Costs:
   - Add own expenses, which is also seeing one's own costs, given to
     every role by its migration, so everyone can, until it's unticked;
   - Approve expenses, for the team or the whole company;
   - Pay expenses, for the whole company, which moves money, and is
     also adding one for someone else.
   - Approve expenses and Pay expenses given to every role holding Pay
     task costs, at its scope, by their migration, as rating was given
     (§7.6).
   - Whoever may approve expenses may approve their own too, so one
     added by the only person who may approve isn't left waiting (the
     owner: "that cost will be stuck"). The audit log says who approved
     each, and whose it was.
4. **Before it's decided:** whoever added it may change it or withdraw
   it; once approved or rejected, not.
5. **Rejected:** with a reason, which whoever added it and whoever it's
   for both see.
6. **Told:** whoever may approve it, when one is sent; whoever it's for,
   when someone else adds one for them, and when it's approved, rejected,
   or paid.
7. **On the payslip:** added to the next month not approved yet, as a
   line of its own, Expenses paid back, and marked paid once that month's
   payroll is approved.
8. **A contract's end:** one approved and not paid yet is paid on the
   final settlement, as owed to them; one still waiting is decided first.
9. **The amount and date:** more than 0, as an expense is money spent,
   not owed; two decimals at most, to the piastre (12.50, not 12.505);
   the date today or before, as it's been spent already. Each said under
   its field as it's typed, and checked again by the server.

**The canvas,** approved by the owner on 29 November: Add cost on the
Costs page, the Expenses tab, Review with the receipt beside it, Reject
with a reason, Pay back three ways, and My costs, as `DESIGN.md` §5.5
(Expenses) now says.

**The permissions,** in the catalogue's Costs, version 21:
- `expenses.add_own` (code 101), for oneself only (Own), as Ask for leave
  is: adding one's own and seeing one's own costs. It reaches nobody else,
  so it isn't for the team or the company. Its migration gives it to every
  role.
- `expenses.approve` (code 102), for the team or the whole company:
  approving and rejecting, one's own included, and seeing the Expenses tab
  as far as it reaches.
- `expenses.pay` (code 103), for the whole company: paying back, which
  moves money, so high-risk, and adding one for someone else. It implies
  `expenses.approve` for the company, as paying one means seeing it.
- Their migration gives `expenses.approve` to every role holding
  `tasks.pay`, at its scope, and `expenses.pay` to those holding it for the
  whole company: Pay expenses is for the company only, so a role paying
  its team's task costs approves its team's expenses and doesn't pay them.

**The steps,** two PRs:
1. **25a, an expense and its decision:**
   - a table of expenses, with row-level security: whose it is, who added
     it, the amount (more than 0, two decimals, a check of its own), the
     date (not after the day it was added, by the company's day), what it
     was for (up to 200 characters), the receipt (a file in the company's
     receipts folder, on this expense only), its status (waiting,
     approved, rejected, paid), who decided and when, and the reason;
   - the company's Ask for receipts and its amount, new columns, off and
     0;
   - the three permissions and their migration;
   - Add cost, the Expenses tab, Review (approve and reject), and My
     costs, with changing and withdrawing one still waiting;
   - an expense's cost name from the company's saved Cost names, as a
     task cost's, with optional details; the Cost name filter on the
     Expenses tab; Saved lists counting and merging expenses too (the
     owner, 30 November);
   - who's told, and the audit log.
2. **25b, paying it back:** from custody (part or all, the rest in cash),
   in cash, or on the next payslip not approved yet, as a line of its own
   marked paid once that payroll is approved; and at a contract's end,
   one approved and not paid on the final settlement, one waiting decided
   first.
   **25b-3 implementation:** pending expenses hold the contract ending.
   The final settlement includes approved unpaid claims, including claims
   queued for a payslip, after calculating salary deductions and recovery.
   They reduce a final salary overpayment before a debt is recorded.
   The expense rows are reserved with the settlement under payroll's
   expense lock and marked paid when the run carrying it is marked paid.
   If the company has no Payroll, approved expenses stay available for
   direct payment. Amounts and claim IDs are rechecked at confirmation.
3. **25c, the expenses report** (the owner, 30 November), after 25b: an
   Expenses statement like a client's statement, for a period, with the
   totals per cost name and each expense under its name, to print or save
   as a PDF; and the same as an Excel sheet. Its own mockup first.
   The statement follows the Expenses tab's scope, defaults to last month
   and groups all claims by cost name using the date spent. The statement
   and workbook show the claim status and label the figures as claimed.

Apart from these, a small fix for task costs (the owner agreed, 30
November): a cost name typed as a saved one is linked to it even where the
company doesn't keep cost names to its list, as an expense's is, so the
client's statement and the filters count it. Its own PR, after #460.

Each with its tests written first, a control for each rule, the flows on a
scratch database with made-up people, and the web audit.

### 7.26 The home page's overview, for whoever manages others (Done)

The owner, 29 November: "the admins dashboard appears for all user,
investigate and fix imediatly".

**The cause:** the home page showed the Admin overview to anyone holding
View tasks. On 28 November a company's Employee role was given View tasks
for the company, so its employees could see its tasks, and from then on its
12 employees had the overview instead of their own dashboard: the
company's task totals, the whole company's bonuses and deductions, and
Create new task, which they may not use. Its Team Leaders, given View tasks
for the company but seeing only their team's people, had the whole
company's bonuses and deductions too. Nothing was changed on the live
database; it was read only, to find this.

1. **The overview is for whoever manages others:** they hold View tasks,
   and also Review tasks or View employees. Someone who may only view tasks
   keeps their own dashboard: their tasks, their day off credit, their own
   bonus and deductions.
2. **Others' bonuses and deductions are their pay:** shown only with
   Salary view, and only as far as it reaches, their team's for a team.
   Before, they followed View tasks. The owner, asked whether they should go
   with View employees, which a built-in Team Leader holds, or Salary view,
   which it doesn't: "i'd rather it needed "Salary view"". So a built-in
   Team Leader no longer sees their team's; on the live database only the
   Admins hold Salary view.
3. **Create new task** is shown only to someone who may create a task.
4. **Someone's own dashboard opens their own tasks:** its progress, its
   chart by status and View all link to their own tasks (`?view=my`), as
   they count. Holding View tasks, they opened the company's or the team's
   (Codex's review on #458).

Built-in roles see what they did. Tests in `lib/home-by-package.test.ts`;
7 controls.

### 7.27 The version label (Done, #463, merged on 30 November)

The owner, 30 November: "lets show the named release for the client but as
(Version 1, version 1.56 and so on) knowing that we currently are in v1 and
on hovering show the release date and a short code … and when clicking on
it a pop up page appears with the release date and a short code under it
the What's new". From the mock-up, the owner picked A, the bottom of the
side bar, and C, under the sign-in box. DESIGN.md §5.5 has how it looks.

**How the number counts, by itself:**
- Each production release is recorded the first time the app runs it: its
  commit, the day it was built, and the version before the dot. A table of
  its own, `Release`, with RLS on and nothing for anyone else to read.
- The number after the dot is how many releases of that version came
  before it: the first is "Version 1", the next "Version 1.1".
- The version before the dot is a constant in the code. Raising it starts
  the count again.
- Two releases recorded at the same moment are numbered one after the
  other: recording takes one lock for all releases, so each counts only
  rows already saved, and a release's number never changes between
  servers (Codex's review on #463).
- A preview or a computer records nothing and reads "Preview".
- The day comes from the build itself, and the code is the commit's first
  seven characters, so neither can be typed wrong.

**What's new:** a list in the code, each entry's day and its words in
English and Arabic, added with each change people can see. Newest first in
the dialog.

**Switching What's new off:** the owner, 30 November: "I want in the option
of the system to be able to allow enable/disable showing what is new". A
switch on System settings, "Show what's new", on by default, for all of
Nizmo, as the owner picked over one for each company: the sign-in page has
no company. Off, only What's new is left out of the dialog; the label, its
tip, the version, the day and the code stay, as the owner picked. A column
on `SystemSettings`, kept in the audit log like the others, and given with
the release by `GET /api/version`. Opening the dialog asks again whether
What's new is on, so a change shows the next time it's opened, without
reloading the page (Codex's review on #463).

**Who sees it:** anyone, signed in or not. It reads the version, the day
and the code, nothing about any company, so it needs no permission.

**Steps:** one PR. The table and recording a release, the label in the
side bar and on the sign-in page, its tip and its dialog, and What's new
with this week's changes.

### 7.28 Task costs: up to 10,000,000 at once (Done, #464, merged on 30 November)

The owner, 30 November, with a screenshot of a task being handed in with
a cost of 10,050 EGP refused: "I want to increase the cost number that can
be added to 10000000". The costs added to a task at once could total at
most 10,000; now 10,000,000. One limit, in the code
(`TASK_COSTS_AT_ONCE_MAX`), used by the check and by its message, so the
two can't disagree. The amount column holds 12 digits with 2 decimals, so
no migration. Expenses keep their own limit, what the column holds.

**Steps:** one PR, with a test that a total of 10,000,000 is taken and one
over it is refused.

### 7.29 The server's refusals in the page's language (Done, #467 and #468, merged on 3 December)

Found on 1 December, building expenses (#465): when the server refuses
something, the message it sends is in English, so an Arabic page shows an
English sentence. A few screens (expenses, custody) already turn the
refusal's code into their own words; every other screen shows the
server's sentence as it came.

**How:** the server answers in the page's language, so no screen has to
change.
- Each refusal the server knows (`KNOWN_REFUSALS`, `lib/api-errors.ts`,
  333 of them) gets its Arabic sentence, kept beside the English one, in
  `lib/api-errors-ar.ts`.
- The standard handler reads the page's language as the layout does: the
  `NEXT_LOCALE` cookie, or the browser's language where there's none
  (`resolveLocale`). On an Arabic page it answers in Arabic; otherwise in
  English. The code it answers with is the same in both, so screens that
  turn codes into their own words go on doing so.
- The logs and the audit log keep the English, as now, so a refusal reads
  the same whoever met it.
- The two sentences of the step-up check (an authenticator code, or
  two-factor to set up first) are answered the same way.

**Kept as they are:** the Arabic follows the app's rules: gender-neutral
(«يُرجى», never «اختر» or «ابحث»), Arabic digits, and "Nizmo" in Latin
letters. A test fails on a code with no Arabic, an Arabic one with Latin
digits, or one whose numbers aren't the English one's.

**Steps:**
1. The shared refusals and the handler, one PR.
2. The routes' own sentences, answered the same way. Counted on 3 December
   as about 340, not 63: the routes' own refusals, the shared rules' and the
   standard handler's own (signed out, the package, too many tries).

**How step 1 is built:** `refusalIn(code, locale)` in `lib/api-errors.ts`
picks the sentence; `requestLocale(req)` in `lib/locale.ts` reads the
request's NEXT_LOCALE cookie, else its Accept-Language, through
`resolveLocale`, as the layout does. The handler, the step-up answer, the
invitation's two routes and the three task routes that say a shared refusal
themselves (deleting, paying in bulk, the bulk upload) answer through them.
The agents' routes stay in English: no page reads them.

**How step 2 is built:** each sentence a route or a shared rule writes
itself has its Arabic in `lib/api-sentences-ar.ts`, kept by the English
sentence, and the few with a date, a time, a name or a reference in them by
their shape. The standard handler looks at what a route answers: a refusal
(400 and above) on an Arabic page whose `error` is one of them is answered in
Arabic, with everything else in it as it was (its status, its code and what
else it carries), and the English it wrote beside it, as `english`: a screen
that turns a sentence into its own words ("Username in use" under the
username) reads it as written, through `sentenceOf` (lib/server-sentence.ts),
and a test fails on a screen comparing one without it. So the routes don't change, and a new sentence without its
Arabic fails a test that reads every route. The routes the handler doesn't
wrap and people reach (setting a password from an invitation, forgetting
one) answer through the same function. The overnight jobs, the health check
and the agents' routes stay in English: no page reads them.

### 7.30 The home page with no one signed in (Done, #488, merged on 10 December)

Found on 1 December, in the live site's errors: since 26 November, about
once a day, the home page fails reading the signed-in person's day-off
balance with no person to read it for. The page reads who's signed in from
the session and doesn't check there's someone: a session whose person is
gone (one just expired, say) gets as far as the reads and fails there.

**The fix:** with no one in the session, the page sends them to sign in,
as every other page does, before anything is read. A test that the page
stops there, and one PR.

**Implementation (6 December):** the dashboard page and its layout both
require a user ID before loading data. They send an ended session to
`/api/auth/ended`, which clears stale session cookies before sign-in.
The route still sends a valid session back to the dashboard. Tests cover
no session, a partial session without a user ID, and valid sessions.

### 7.31 No connection, said (Done, #489, #510 and #545, merged 10 to 14 December)

The owner, 2 December: "I want when the website is offline and a user
attempt to make an action to show for his that there is no connection".
Today nothing notices: a save that can't reach the server shows a general
error at best, sometimes nothing, and the person can't tell whether it was
saved.

1. **While offline,** a thin bar at the top of every page: "No connection.
   What you do now won't be saved until it's back." Back online, "Back
   online" for a moment, then it goes.
2. **An action tried offline:** where they acted, "No connection, so this
   wasn't saved. Try again once you're back online." The form keeps what
   they typed.
3. **In one place:** every request the app sends goes through one check,
   so every screen has it, and every new one.
4. **Nothing is queued** to send later: payroll, attendance and money
   never go through late without the person knowing.
5. **No permission:** everyone sees it.

**Steps:** one PR, its tests first, the web audit.

**Implementation (6 December):** the root connection bar listens for the
browser's connection state. The existing fetch interceptor refuses
same-origin API writes while offline, before sending them. User actions
get the shared error toast, and background activity stays quiet. If an
in-flight request loses its response, its toast says to check whether it
was saved. Reads keep their existing behavior, and no write is replayed
when the connection returns.

**Badge (14 December):** the owner saw the bar on the preview and asked for a
badge instead; approved on canvas N9tvb9q6XEB2LELjQ19Cuc ("No connection
badge (#545)"). It sits in the top bar's end side (right in English, left in
Arabic), so it covers no page button: light red, "No internet connection",
with a crossed-out Wi-Fi icon, staying while offline; green, "Connected
again", with a Wi-Fi icon, for 3 seconds when the connection returns. A page
with no top bar shows it in the top end corner. While offline, a page's own
action buttons and form submit buttons are greyed out with the same icon, and
the page's actions say they need an internet connection. The toasts stay as
they were: one message per failure.

### 7.32 Editing an obligation (Done, #511, merged on 10 December)

The owner, 2 December: "I want to be able to edit an obligation", with a
permission of its own. Today an obligation's title, description, deadline,
difficulty, client and repeat can't be changed once it's made; its only
permission past adding, Reassign obligations and move them along
(`obligations.edit`), reassigns it, moves it along and takes files off.

1. **Edit,** on its page, opening the form it was made with, filled in:
   title, description, deadline, difficulty, client, repeat.
2. **Not once decided:** approved, waiting for its rating, or archived, as
   its points are settled.
3. **Told and kept:** whoever it's assigned to is told "This obligation was
   edited", and the audit log keeps who, what, from what to what.
4. **Changed by someone else meanwhile:** the save is refused and the page
   shows it as it is now, as other edit forms do.
5. **Its own permission,** Edit obligations, apart from reassigning, as
   Edit tasks is apart from Transfer tasks, for the team or the company.
   Its migration gives it to every role holding Reassign obligations and
   move them along, at its scope, so nothing changes until a company takes
   it away.

**Steps:** one PR, its tests first, a control for each rule, the flows on a
scratch database with made-up people, and the web audit.

**Implementation:** Edit obligations is `obligations.edit_details`. It
starts with the same scope as Reassign obligations in existing roles and
templates. The shared form shows the saved fields and keeps their version
when switching languages. The server checks the version, permission and
status inside the obligation's lock, keeps an
unchanged deadline and its extension, and records the changed fields and
assignee notices in the same transaction. Before creating a repeat, the
overnight job and the workflow that marks an owner check the saved schedule
and whether a repeat already exists under the obligation's lock. Marking
an owner releases its locks and retries if the obligation is busy.

### 7.33 Obligations, reviewed (Done, #466 and #469 to #475, merged 3 to 4 December)

The owner asked on 2 December for a full review of the obligations
workflow, with "the notification system is not applied to it and the live
connection is not applied to it" to start from. Read from the code, and the
live database read-only, as counts only: 61 obligations, 59 monthly and 2
daily.

**Found:**
1. **Repeating ones stop.** The next one is made only once the last is
   approved or completed: 29 monthly ones handed in for November wait for
   approval, so December's weren't made, and a rejected one's series
   stopped for good.
2. **Nobody is told one was handed in,** and the home page's overview
   counts tasks waiting for review but not obligations waiting for
   approval: 30 wait, 29 past their deadline.
3. **"Assigned by" says Super Admin** on every one the overnight run made:
   it doesn't copy who assigned the first.
4. **The home page's My obligations** shows the five with the earliest
   deadlines whatever their status, so old finished ones push out the open
   ones.
5. **A notification's link** opens the list's first page, where the
   obligation may not be, so it isn't shown.
6. **Sorting** sorts only the ten rows on the screen (Tasks too).
7. **Rejected is an end:** no reason, no way to do it again, and the page
   tells the person nothing.
8. **Notifications** only for approved, rejected, reverted, the repeat and
   ratings: none for one given to someone, reassigned (to whoever's added
   and whoever's taken off), handed in (to who approves it) or deleted.
   Reverting writes its notice past the notification service.
9. **No live updates:** the list and its page change only on reload, and
   new ones aren't marked as they come, as tasks' are.
10. **No comments or history** on an obligation, as a task has.
11. Smaller: opening one as its person moves it from Pending to In
    progress with no audit log; an update's audit log keeps the request
    as sent, not what changed; an unused list API (`GET
    /api/obligations`) names people in English only.

**Decided by the owner (2 December):**
- **Every finding is fixed,** in the PRs below.
- **The repeat rule:** the next one is made when the last one's deadline
  passes, whatever its status: waiting, rejected or overdue. It's a new
  one made from the last, its people, client, repeat and who assigned it
  included, with the next deadline, Pending; the last stays as it is, to
  be approved, rejected or handed in late, so each month keeps its own
  record, points and rating.
- **Its person doesn't hand it over themselves:** "that breaks the concept
  of assigning the obligation". Only whoever may reassign does.
- **The permission split:** Reassign obligations and move them along
  becomes two, Reassign obligations and Move obligations along (back to
  Pending, archived, completed when its person was deleted). Their
  migration gives both to every role holding the one, at its scope.

**Chosen here, for the owner to see:**
- **Rejecting asks for a reason,** shown to the person, who can do it again
  and hand it in again: rejected, it goes back to In progress, with the
  reason on the page. Past its deadline, the dialog also asks for days to
  redo it (§7.34); with none, it stays rejected (the owner, 2 December).
- **A notification opens the obligation's own page,** not the list.
- **Sorting sorts the whole list,** on the server, for obligations and
  tasks alike.

**Steps,** four PRs, each with its tests first, a control for each rule,
the flows on a scratch database with made-up people, and the web audit:
1. **33a, repeats, notices and counts:** the repeat rule (and, once live,
   the overnight run makes the 29 missing December ones); who assigned it
   carried on; notices for given, reassigned, handed in and deleted, and
   reverting's through the service; Obligations waiting for approval on the
   home page's overview; My obligations showing the open ones first.
2. **33b, live updates:** a live channel for a company's obligations, as
   tasks have, so the list and the page draw themselves again, and new ones
   are marked as they come.
   **How 33a is built:**
   - Each repeat keeps the one it was made from, `repeatOfId` on
     Obligation, a new column (additive, unique, set null if that one is
     deleted), so the overnight run makes one next per obligation once,
     whatever its title becomes (§7.32 lets it be edited). One made before
     the column, with none, is matched as now, by its title, company and
     next deadline.
   - The overnight run (`stillToRecur`, `processRecurrentObligations`)
     takes every repeating one whose deadline has passed, archived ones
     left out, not only the finished ones, and copies who assigned it.
     Owners are still left off it (§7.3).
   - Who may approve one handed in, as expenses find theirs
     (`holdersOf`): the company's holders of `obligations.approve` for the
     company, and the Team Leaders of those on it who hold it for their
     team; never whoever handed it in, nor anyone on it holding it for the
     company.
   - Reverting's notice goes through `NotificationService.notifyMany`.
   - Home: Obligation approvals counts Pending confirmation within
     `obligations.approve`'s reach; My obligations reads only the open
     statuses.
   - Marking an owner (the owner, 3 December, on #466): "marked an owner
     right away, with that series simply leaving them off and of course
     with adding the alternate". `OwnerService.set` takes an alternate for
     each repeating obligation of theirs still to make its next one;
     missing, it's refused `OWNER_ALTERNATES_NEEDED` with those listed and
     the people the dialog offers (the company's, for `obligations.edit`,
     not them, no owner). Given, it checks each alternate as reassigning
     does, adds them, and makes each next one then, linked as overnight,
     for the others on it and the alternate. Open tasks and obligations
     are still moved first.
   **How 33b is built** (`REALTIME_PLAN.md`, part 7):
   - A migration, additive (`20270216000000_live_obligations`): triggers
     on `"Obligation"` and its people (`"_ObligationAssignees"`), one for
     each event, per statement, calling `live_company_signal('obligations',
     …)` with the companies it touched, as cash advances do. Someone put on
     or taken off one reads its company from the obligation; one deleted
     with its people is told by the obligation's own trigger.
   - `obligations`, a kind of its own (`LiveKind`), heard on the channels
     already joined, and drawn once as they're joined.
   - The Obligations list: `useLive('obligations', () => router.refresh())`
     and `useArrivals('obligations', sorted, o => o.id)` for its rows'
     tint. An obligation's page: `useLive('obligations', () =>
     router.refresh())`.
   - Opening one as its person still moves it from Pending to In progress
     (33c gives that its audit log): that write sends one signal, and the
     page drawn again finds it In progress, so it writes nothing more.
   **33c in parts,** each its own PR: 33c-1 the permission split; 33c-2
   rejecting with a reason and doing it again; 33c-3 notifications opening
   the page, and sorting the whole list; 33c-4 the smaller findings.
   **How 33c-1 is built:**
   - `obligations.move` (code 104), Move obligations along, for the team or
     the company, beside `obligations.edit`, which is now Reassign
     obligations. Catalogue version 22.
   - Move along: any status an assignee can't set themselves (back to
     Pending, archived, completed for someone deleted, or moving along one
     somebody else holds), and taking off files someone else added; held
     for a team, for the team's obligations only, as now. Reassign: who
     it's for, and the alternates asked for as an owner is marked.
   - Its migration (`20270217000000_obligation_move_permission`) gives
     `obligations.move` to every role holding `obligations.edit`, at the
     scope it's held at, and to each role template naming it; the built-in
     Admin (company) and Team Leader (team) hold both. Nothing anyone can
     do changes until a company unticks one.
   - On an obligation's page, with someone it's for deleted: Reassign for
     whoever may reassign, Mark as completed for whoever may move it along;
     the card shows for either.
   **How 33c-2 is built:**
   - Three columns on Obligation, a new migration, additive
     (`20270218000000_obligation_rejection`): `rejectionReason`,
     `rejectedAt` and `rejectedById` (set null if that person is deleted).
   - Rejecting (`status: REJECTED`, by whoever may approve it, as now)
     needs `rejectionReason`, trimmed, 1 to 300 characters; without one
     it's refused, `REJECTION_REASON_NEEDED`, 400, in the page's language
     (§7.29). Before its deadline it's saved In progress, with the reason,
     when and by whom; past it, Rejected, the same. The audit log's
     update keeps the reason with what was sent.
   - Approving clears the three.
   - Its people are told with the reason: `notice_obligation_sent_back`
     or `notice_obligation_rejected_why`; old notices keep their key.
   - The page: Reject opens its dialog; the details show who rejected it,
     when and why, while it's not approved; Your submission says it was
     sent back, or that past its deadline it can't be handed in again.
   - Days to redo one rejected past its deadline wait for §7.34, as
     decided.
   **How 33c-3 is built:**
   - `noticeTarget` (`lib/notice-target.ts`): an obligation's notice leads
     to `/dashboard/obligations/{id}`; taken off one or deleted, still
     nowhere. Its rating reminder the same.
   - One sort for both lists (`lib/list-sort.ts`): the five keys the
     select offers, read from the address. Deadline and Newest/Oldest are
     the query's `orderBy`, with the id after so a page never repeats or
     misses one. In progress first reads each matching row's id, status and
     when it changed, orders them by the status's place and then the latest
     change, and fetches the page's rows by id, in that order, the id
     after; a status not in its list comes last.
   - The lists show the rows in the order they came; picking a sort goes
     to the first page.
   **How 33c-4 is built:**
   - Opening one as its person (`ObligationService.opened`, called by its
     page): moved from Pending to In progress only if it is still Pending
     and theirs, in one write, and then an audit log, `UPDATE_OBLIGATION`,
     with the status's change and `onOpening`. Two tabs opening it at once
     write one log.
   - An update's audit log keeps what changed, not the request: the
     status, from and to, as saved (rejected before its deadline reads In
     progress); the people added and taken off, by id, as other logs keep
     them; the files added and taken off, by name; the rejection's reason.
     What didn't change isn't kept. Older entries stay as they were.
   - `GET /api/obligations` names its people in both languages, with their
     ids, as the other lists do, for whoever reads it to name them in the
     page's language.
3. **33c, the rest:** the permission split and its migration; rejecting
   with a reason and doing it again; notifications opening the page;
   sorting the whole list; the smaller findings.
4. **33d, comments and history** on an obligation's page, as a task's.
   **33d in parts,** each its own PR: 33d-1 comments; 33d-2 history.
   **How 33d-1 is built:**
   - A table, `ObligationComment` (a new migration, additive, RLS on as
     every table's): its obligation (deleted with it), its writer (set null
     if that person is deleted, their name kept with it in both languages,
     as written), the words (trimmed, 1 to 1000 characters) and when.
   - `ObligationCommentService`: `list` and `add` for whoever may open the
     obligation (`verifyResourceAccess`, as its page); `remove` for the
     writer only. Adding tells the others on it and whoever assigned it,
     `notice_obligation_comment`, its words cut at 80 characters.
   - Routes: `GET` and `POST /api/obligations/{id}/comments`, `DELETE
     /api/obligations/{id}/comments/{commentId}`, refusals in the page's
     language (§7.29).
   - The page reads its comments with it, and a card at its end lists them
     newest first, with the field to add one; the live channel (33b)
     draws it again when someone else comments: adding one changes the
     obligation's `updatedAt`.
   **How 33d-2 is built:** the same card reads the obligation's audit
   lines (`UPDATE_OBLIGATION`, `REVERT_OBLIGATION`) beside its comments,
   each said in words from what 33c-4 keeps, names in the page's language.
   - `lib/obligation-history.ts`, with no database: an audit line's
     details into sentences. A status's change says what it was: opened
     (`onOpening`), handed in (to Handed in), approved (from Handed in to
     Approved, Completed or Awaiting rating), rejected (to Rejected), sent
     back (from Handed in to In progress with a reason), or else moved
     from one to the other; then people added and taken off, files added
     and taken off, and the reason. A line with nothing it knows, as the
     requests kept before 33c-4, reads "Changed."; one with nothing at all
     is left out.
   - Reverting writes two lines today, the service's with its statuses and
     the route's own with the request; only the service's (`newStatus`) is
     read. Creation has no line: it's the obligation's `createdAt` and
     `createdBy`.
   - `ObligationHistoryService.list` (in the comments' service, behind the
     same `openFor`): the lines, oldest first, each with whoever did it
     (a person or a Super Admin) and the people they name, in both
     languages; someone deleted is named as such.
   - The page reads it beside the comments, and the card lists both,
     newest first; a history line has no Delete.

### 7.34 Extending a deadline (Done, #477 to #482, merged 4 to 5 December)

The owner, 2 December: a button, for tasks and obligations, shown once the
deadline is reached, to extend it, and an obligation's extension "do not
impact the assigned deadline date for the recreation frequency"; and, as an
obligation is rejected past its deadline, to give it days to be redone.
Today both lock once the deadline passes: its person can't add files or
save, and is told to see whoever assigned it.

1. **Extend deadline,** on a task's or an obligation's page, only once its
   deadline has passed and it isn't handed in or decided (Pending, In
   progress, or reopened by a rejection). It asks how many days, 1 to 30,
   and a reason, optional, and shows the new date before saving. The time
   of day stays; the days are the company's. It can be extended again.
2. **Its own date:** the deadline stays as it was set, and the extension is
   kept beside it, "Extended to"; the lock and overdue read the extension.
   An obligation's next repeat is worked out from its deadline, never the
   extension. Both show: "Deadline 30 Nov, extended to 5 Dec (5 days)".
3. **Past the next repeat:** allowed, with a warning before saving that the
   next one will be due meanwhile (the owner).
4. **Rejected past its deadline:** the reject dialog, with its reason, asks
   for days to redo it, 3 unless changed. With days, it goes back to In
   progress until then; with none, it stays rejected (§7.33).
5. **Handed in late:** handed in after the deadline, within an extension,
   it's handed in as any other, and marked "Handed in late" on its page
   and on the rating screen, so whoever rates it sees it took more time.
6. **Told and kept:** its people are told "Your deadline for {title} was
   extended to {date}"; the audit log keeps who, by how many days and why;
   the history (§7.33, 33d) shows it.
7. **Its own permission,** Extend deadlines, one for tasks and one for
   obligations, for the team or the company (the owner, apart from
   editing). Their migration gives it to every role holding Edit tasks, or
   Reassign obligations and move them along, at its scope.
8. **Ask for more time,** for its person, on their own task or obligation
   once it's past its deadline: the days and a reason, a request on the
   Requests page; approving it extends it, by whoever may extend it.
   A permission of its own, Ask for more time, one for tasks and one for
   obligations, as some companies won't use it: given to no role until a
   company gives it.
9. **A reminder, for obligations only** (the owner): its people are told
   once, up to a day before its deadline, while it's open: "{title} is due
   {date}". The overnight run sends it, so it comes between a day and a
   few hours before.
10. **Later, with reports:** how often each person's deadlines were
    extended, on the employee overview.

**Steps,** after §7.33, each with its tests first, a control for each rule,
the flows on a scratch database with made-up people, and the web audit:
1. **34a:** the extension (its column on tasks and obligations, additive),
   its permissions and their migration, the button, the rejected dialog's
   days, Handed in late, who's told and the audit log. **In three PRs:**
   34a-1 an obligation's extension; 34a-2 a task's; 34a-3 the rejected
   dialog's days and Handed in late.
   **How 34a-1 is built:**
   - `Obligation.extendedTo`, a nullable time (a new migration, additive).
     Null until extended; each extension sets it again.
   - `obligations.extend`, Extend obligations' deadlines, for the team or the
     company, implying View obligations. Its migration gives it to every role
     holding `obligations.move`, at that scope, and to the role templates
     naming it, as `obligations.move`'s did from `obligations.edit`.
   - `lib/deadline-extension.ts`, with no database: the deadline that counts
     (the extension, else the deadline), whether it may be extended (past it,
     Pending or In progress), and the new date: today on the company's
     clock at the deadline's time of day, plus the days, 1 to 30.
   - `ObligationService.extend(id, days, reason, session)`: the permission
     over it (a team's reaches the team's), the checks above, one write that
     sets `extendedTo` only while it's still the same, the people told
     (`notice_obligation_extended`), and an `EXTEND_OBLIGATION` audit line
     with the days, the new date and the reason, which the history reads.
   - `POST /api/obligations/{id}/extend`, its refusals in the page's
     language (§7.29).
   - The page: its overdue and lock read the date that counts; Deadline
     reads "{date}, extended to {new}"; the button and its dialog; the next
     repeat's date for the warning comes from the deadline as set.
   - Elsewhere that reads "overdue" from the deadline (the lists, Home's My
     obligations) reads the date that counts.
   **How 34a-2 is built,** as 34a-1, for tasks:
   - `Task.extendedTo`, a nullable time (a new migration, additive).
   - `tasks.extend`, Extend tasks' deadlines (code 106), for the team or the
     company, implying View tasks. Its migration gives it to every role
     holding `tasks.edit`, at that scope, and to the role templates naming
     it. Built in: the Admin for the company, the Team Leader for the team.
   - `TaskService.extend(id, days, reason, session)`, under the task's lock
     (`SELECT … FOR UPDATE`, as its other writes): the same checks and the
     same new date (`lib/deadline-extension.ts`, unchanged), one write that
     sets `extendedTo` and adds a `TASK_EXTENDED` line to the task's log
     (who, when, the new date and the reason, no words of its own), its
     people told (`TASK_EXTENDED`, `notice_task_extended`, never whoever
     extended it), and an `EXTEND_TASK` audit line.
   - `POST /api/tasks/{id}/extend`, its refusals in the page's language.
   - The page: overdue, the lock and the live clock read the date that
     counts; Deadline reads "{date}, extended to {new}"; Extend deadline and
     the shared dialog (no next-repeat warning); the log line in the page's
     language.
   - The Tasks list's overdue, its date and its deadline sorts, and Home's
     overdue tasks and this week's tasks, read the date that counts.
   - Not changed: the lateness flag on approving still reads the deadline
     as set, until 34a-3's "Handed in late".
   **How 34a-3 is built:**
   - Point 4 is an obligation's: a task rejected is decided (§7.6) and isn't
     redone, so its review asks for no days.
   - `ObligationService.update`, rejecting past the date that counts, reads
     `redoDays`: none (absent or empty) keeps it rejected; 1 to 30 sets
     `extendedTo` to the new date (`extendedDeadline`, the company's clock)
     and sends it back to In progress; anything else is refused
     (`EXTEND_DAYS_INVALID`, said in the page's language). Before the date
     that counts, it's sent back as now and the days are not read. Its people
     are told `notice_obligation_sent_back_by` with the date; an
     `EXTEND_OBLIGATION` audit line beside the rejection's keeps the days and
     the new date (`onRejecting`), which the history reads as an extension.
   - `handedInAt`, a nullable time on `Task` and `Obligation` (one new
     migration, additive), set each time it's handed in: a task submitted
     (not a draft) or moved to Pending confirmation by a transfer; an
     obligation moved to Pending confirmation. Before this, it's empty, and
     nothing is marked.
   - `handedInLate(item)` in `lib/deadline-extension.ts`: handed in after the
     deadline as set.
   - Both pages: "Handed in" in the details while it's handed in or decided,
     with "handed in late" when it was. `WorkRating` takes the hand-in and
     the deadline, and its card says "Handed in late" under its intro.
   - The task's approval stops adding its "Lateness detected" log line.
2. **34b:** Ask for more time and its permissions, on the Requests page.
   **In two PRs,** as 34a: 34b-1 an obligation's, with the table both use;
   34b-2 a task's.
   **How 34b-1 is built:**
   - `DeadlineRequest`, a new table (RLS on, as every table): who asked, the
     company, the obligation (a task's in 34b-2), the days, the reason, its
     status (Pending, Approved, Rejected, Withdrawn), who decided it and
     when, the rejection's reason, and the date it extended it to.
   - `obligations.ask_time`, Ask for more time on obligations (code 107), one's
     own only (`personal`), given to no role: no migration, and no catalogue
     raise, as `dayoff.request`'s.
   - `DeadlineRequestService` (`lib/services/deadline-request.service.ts`):
     - `ask(obligationId, {days, reason}, session)`: its person holding the
       permission, the obligation Pending or In progress and past the date
       that counts, days 1 to 30, a reason of up to 500 characters, and none
       of theirs waiting on it (under the obligation's lock). Whoever may
       extend it is told (`notice_more_time_asked`).
     - `withdraw(id, session)`: whoever asked, while it waits.
     - `decide(id, {approve, reason}, session)`: whoever holds Extend
       obligations' deadlines over it, never their own. Approving extends it
       through the same code as Extend deadline (one shared step, under the
       obligation's lock), with the reason they asked with, and keeps the new
       date on the request; whoever asked is told (`notice_more_time_approved`),
       its other people as Extend deadline tells them. Rejecting keeps the
       reason; whoever asked is told (`notice_more_time_rejected`, or
       `_plain` with none). Each writes one guarded update, so a request
       decided twice at once is decided once.
   - Routes: `POST /api/obligations/{id}/more-time`, and
     `PATCH /api/deadline-requests/{id}` (`decision` APPROVE, REJECT or
     WITHDRAW), their refusals in the page's language.
   - The Requests page: a kind, `moreTime`, its source in the feed (Mine:
     theirs; To review: whoever holds Extend obligations' deadlines, a team's
     reaching the team's), its row, details, Approve, Reject and Withdraw.
   - The obligation's page: Ask for more time and its dialog, and the note
     while one waits.
   **How 34b-2 is built,** on the same table and routes:
   - `tasks.ask_time`, Ask for more time on tasks (code 108), one's own only
     (`personal`), given to no role, as `obligations.ask_time`.
   - Extend deadline's task step shared, as the obligation's is:
     `lockedTaskForExtending` and `extendTaskLocked` in
     `lib/services/task.service.ts`, used by `TaskService.extend` and by
     approving, so the two can't read differently. Approved, the log line is
     under whoever approved it, with the reason asked with; the audit line
     names the request.
   - `DeadlineRequestService.askTask(taskId, …)`: as `ask`, for a task, its
     person holding `tasks.ask_time`, the Tasks module. `decide` and
     `withdraw` read the request's item: a task's needs the Tasks module and
     Extend tasks' deadlines over it; whoever may decide it is told by those
     rules.
   - Route: `POST /api/tasks/{id}/more-time`; deciding and withdrawing on
     `PATCH /api/deadline-requests/{id}` as now.
   - The Requests page: the feed's `moreTime` source reads a task's too
     (the Tasks module, Extend tasks' deadlines, a team's reaching the
     team's by the task's people); its details link to the task.
   - The task's page: Ask for more time and the obligation's dialog (one
     component, its route passed in), the note while one waits, read again
     when a request changes.
3. **34c:** the obligations' reminder.
   **How 34c is built:**
   - `Obligation.remindedAt`, a new column, null until its people are
     reminded (additive migration).
   - `ObligationService.remindDue(now)`: each obligation Pending or In
     progress, not reminded, whose date that counts (its extension once it
     has one) is after now and no later than a day from now. Each is marked
     reminded by one guarded update (`remindedAt` still null), so two runs at
     once tell its people once; then each of its people is told
     `notice_obligation_due` ("{title} is due {date}."), type `OBLIGATION_DUE`,
     the date as its company's calendar reads it. How many were reminded.
   - Called by the overnight obligations run (`/api/cron/obligations`, 03:00
     UTC) after the repeats are made, so a new repeat due within the day is
     reminded too. Its result names how many.
   - The bell's row opens the obligation's page (`OBLIGATION` in its type).

### 7.35 Fake locations (To review again, last in the order)

The owner, 2 December, with advice on GPS spoofing (fake GPS apps, mock
locations) to investigate. Read from the code on 2 December.

**The owner, 3 December: last in the order, and reviewed again before
it's built.** "the check-in in the task should be accessible in the web as
i am not intending to release the app until 6 month later so what i told
you to do was the fix for this issue in the web (the coordinates are plain
data in the request)". So a task check-in stays open from the browser,
and the fix wanted is the web's, for coordinates sent as plain data. What
below leans on the app (points 1 and 2, and "Decided, 3 December" needing
the app's proof) waits for that review, where a way for the web is worked
out. Moved to the end, it no longer comes before §7.24.

**Attendance check-in from the Nizmo app, already guarded:**
- A location the phone says is mocked (Android `isMock()` /
  `isFromMockProvider()`, iOS `isSimulatedBySoftware`) is refused
  (`MOCK_LOCATION`).
- Play Integrity and App Attest prove the request came from the real app on
  a real phone: refused when the company requires it, flagged otherwise.
- A work location's office addresses: a check-in from another is flagged
  (`OFFICE_IP_MISMATCH`).
- A fix vaguer than 50 m, or than the place's radius, is flagged.
- The face check, and the registered phone.
- Not done: impossible travel; the Wi-Fi router (BSSID). Not recommended:
  blocking developer mode alone (catches honest people; Play Integrity
  already fails most rooted phones), or reading GPS "jitter" (too many
  false alarms).

**Task locations, weak:** the task page reads the browser's location, in
the app too, and the server takes the coordinates as sent, checking only
their distance and accuracy. No mock check, no proof of the app, no
registered phone, and the coordinates can be sent by hand with no GPS app
at all. Today it only marks a task's location Correct; with §7.24 a Correct
one counts as attendance, so this comes first.

**Suggested:**
1. **Task locations through the app's own checks:** the mock check, the
   app's proof and the registered phone, as a check-in's, with the
   request's address kept. A mocked one is refused.
2. **Only the app's count as attendance** (§7.24): one sent from a browser
   is still added, marked "Sent from a browser", and never counts on its
   own; its reviewer can still mark it Correct.
3. **Impossible travel:** two of a person's locations in a day farther apart
   than about 150 km/h allows, the later is flagged, for check-ins and task
   check-ins alike.
4. **Later, optional:** the office's Wi-Fi routers on a work location, as
   more proof, Android only (iOS needs Apple's special permission).

**Open, for the owner:** whether to add these, before §7.24 (1 to 3), and
whether to include 4.

**Decided, 3 December: coordinates sent by hand.** The owner: "lets add
the fix of this in the plan". Today the task page sends the coordinates and
their accuracy as plain data, and the server marks them Correct when they're
close enough, so anyone can send any coordinates, with no app and no GPS at
all. The fix: the server never takes a location's word for itself.
- **Marked Correct by itself only with the app's proof.** The app asks the
  server for a one-time challenge first, as a check-in does
  (`attendance-challenge.service.ts`): used once, for that person and that
  task, gone after 2 minutes. The location is sent with it and with Play
  Integrity's or App Attest's token over the challenge, the coordinates,
  their accuracy and the time, from the person's registered phone, the
  phone saying it isn't mocked. The server checks all of it, as for a
  check-in, then the distance and the accuracy as now.
- **Anything else is Not checked, never Correct by itself:** sent from a
  browser, from an unregistered phone, with no proof or a proof that fails,
  or a challenge used already or expired. It's still added, marked "Sent
  from a browser" or "Couldn't be checked", for its reviewer, who may still
  mark it Correct or Wrong by hand, as now. A mocked one is refused, as a
  check-in's is.
- **The time is the server's:** when it arrived, not a time the request
  says, and one older than its challenge is refused.
- **Its request's address kept** with it, for the reviewer and the company's
  office addresses, as a check-in's.
- **Ones marked Correct already** stay as they are; from the change on,
  only the app's proof marks one by itself. A place moved re-checks only
  the ones with proof (`autoVerified` today re-checks any).
- **A company with no app** in use keeps adding locations from the browser,
  each Not checked until its reviewer decides.
- With §7.24, only a location with the app's proof, marked Correct by
  itself, counts as the day's fingerprint; one marked Correct by hand
  counts as the reviewer decided it, recorded with who did.
- Built as point 1 above, before §7.24; tests first, including a request
  with coordinates and no proof, one with another task's challenge, one
  replayed, and one with a mocked location.

### 7.36 Rating optional (Done, #515, merged on 10 December)

The owner, 3 December: "in the company settings for the review of the task
that i can be optional so the task can be marked completed and until it is
reviewed it gets 0 point and the same for the obligations", and then: "it
will go through all the process but it will skip the rating only".

**The switch is for the rating only.** Handing in, Pending confirmation,
approving or rejecting, and paying a task's costs all stay as they are.
Only the last step, Awaiting rating, is skipped.

- **The settings:** two switches, "Tasks can be completed without a
  rating" on the Tasks tab and "Obligations can be completed without a
  rating" on the Obligations tab. Off to start, so nothing changes for a
  company until it turns one on.
- **With it on:** where the work would now go to Awaiting rating (a task
  once it's approved, or paid if it has costs; an obligation once it's
  approved), it goes to **Completed** instead.
- **0 points until rated:** it shows "Not rated yet" on its page and in
  the lists, and the people on it have 0 points for it. On their own page
  it reads "Not rated yet, 0 points", so it isn't mistaken for a low
  rating.
- **Rated later:** the rating card stays on its page for whoever holds
  Rate tasks or Rate obligations, as it is now: 1 to 10 points each, the
  tags and the note. Once rated, the points are added and "Not rated yet"
  goes.
- **The month the points count in (decided):** the month the work was
  completed, not the month it's rated. Work completed on 30 November and
  rated on 2 December counts in November.
- **Turning the switch off (decided):** only work approved after that goes
  to Awaiting rating. Work already completed without a rating stays
  completed and can still be rated.

**The owner’s decisions:**
1. **Turning the switch on (decided, the owner, 3 December):** work
   already Awaiting rating moves to Completed, not rated yet, at once: its
   reminders stop and the people on it have 0 points for it until it's
   rated. It's left out of the appraisal (§7.38) until then, so no one's
   score drops.
2. **Reminding (decided, the owner, 3 December):** with the switch on, no
   morning reminder and not counted in Home's "Waiting for your rating"; a
   "Not rated yet" filter on Tasks and Obligations instead.
3. **Who's told (decided):** the people on it are told it's completed,
   without points: "Your task {title} was completed. It isn't rated yet."

The implementation records completion before ratings are sent. On the Home
rating summary and in appraisal, a late rating uses that recorded completion
month. Tasks already approved while optional keep that choice through payment
after the switch is turned off. Both switches and the conversion run in the
same transaction. See DESIGN.md for the controls and notices.

### 7.37 Back to In progress (Done, #518 and #537, merged 10 to 13 December)

The owner, 3 December: "a permission to allow a user to move the task or
the obligation status to in progress again".

**What's there already:** only the Super Admin may send a task or an
obligation back to In progress, from Pending confirmation, Approved,
Awaiting rating, Completed or Rejected. A task whose costs are paid
can't be. The points it gave are taken back, its ratings removed, and
the people on it told.

**Decided (the owner, 3 December, all of it):**
- **Two permissions,** "Send tasks back to In progress" and "Send
  obligations back to In progress", each for the team or the whole
  company, as the others are. No role is given them by the migration: the
  company ticks them. The Super Admin keeps it as now.
- **The same rules as the Super Admin's:** not a task with costs paid;
  the points and ratings taken back; the people on it told.
- **Not their own work,** as nobody approves or rates their own.
- **A reason, required,** kept in the audit log and sent with the notice:
  "{title} was sent back to In progress: {reason}".
- **Its deadline:** see the 7 December rules below.
- **A repeating obligation** whose next one is already made keeps it:
  the link (`repeatOfId`) stops a second one being made.
- **Attendance:** a task check-in that counted as a fingerprint (§7.24)
  stays; it was where the person was.

#### Deadline rules for Return to In progress (Updated 12 December. Done, #537, merged on 13 December)

The owner approved this update to PR #496 on 7 December. Use its existing
task and obligation permissions with team or company scope.

| Effective deadline and current status | Action |
| --- | --- |
| Deadline is still ahead, and the status already supports Return to In progress | Return to In progress, keeping the deadline. |
| Deadline has arrived or passed, and the item is Pending confirmation, Completed or Awaiting rating | Ask for a new future deadline and a reason. Save the deadline and return to In progress together. |
| Deadline has arrived or passed, and the item is in any other status | Block Return to In progress. Offer Extend deadline where the separate extension permission and existing status rules allow it. |

- Use the effective deadline, including an existing extension. At the exact
  deadline the overdue rule applies. Check the latest status, effective
  deadline, permissions and payment state on the server when the action is
  saved, including for Super Admin.
- **Approved by the owner on 12 December:** put Return to In progress on
  the Pending confirmation page alongside the review actions for tasks and
  obligations. Show it to whoever may return the item, independently of
  the permission to approve or reject. Keep the earlier hand-in time in the
  return's audit entry, and tell the assignees the reason and the deadline
  that now applies. Keep Approved and Rejected under the overdue unfinished
  rule. Use Extend deadline for overdue work already In progress.
- The Return to In progress permission covers selection of the new deadline
  when returning overdue Pending confirmation, Completed or Awaiting rating
  work. A standalone extension requires its own permission. Use the existing
  1–30 extra days control on the company's clock and show the current
  deadline and the resulting new one before confirming.
- Keep §7.37's scope and own-work restrictions, required reason, assignee
  notification, audit history, and paid-task guard. Record both deadline
  values when the return sets a new one. Preserve existing attendance punches
  and recurring obligation links.

### 7.38 Employee appraisal, a performance score (Done, #514 and #535, merged 10 to 12 December)

The owner, 3 December: "each employee gets (the tasks and obligations that
are reviewed points / total number of them * 10) * 100 and that number
appears beside each employee in the place of all the points", on their
profile "the number ... and another two in addition of it separate for the
tasks and obligations in addition to the total performance", "in the admins
dashboard get top 3 employees", and "in the company settings ... employee
appraisal and it can be opened or not and it is added as a permission to
allow a user to see it or not". Once approved, it goes before §7.35, the
last in the order. The mockup: https://claude.ai/artifact/GoytEyJbshQM4v8nuXmvoy

**The score:** the points given ÷ (the number counted × 10) × 100, a whole
percent. Each finished task or obligation can give up to 10, so 70 points
from 9 is 70 out of 90, 78%.
- **Counted:** each task and obligation the person was on that's rated,
  with its points.
- **Not counted (the owner, 3 December: "the not rated yet are excluded
  from that appraisal"):** work completed but not rated yet (§7.36), until
  it's rated; work still open, waiting for approval, Awaiting rating,
  Rejected; and work finished before ratings came in (its typed points were
  on another scale).
- **Nothing counted:** "Nothing finished yet", never 0%.

**Where it shows:**
- **Employees:** a Performance column in place of Points, the percent, a
  thin bar and "from 9"; sorting by it, highest first.
- **An employee's page and one's own profile:** a Performance card: the
  overall percent large, then Tasks and Obligations each with their own
  percent and "41 points from 5 rated, out of 50"; "1 not rated yet, not
  counted" where there are some; the last few, each with its points.
- **Home:** "Top performers this month", the top 3, each with their
  percent and "38 points from 4 rated", linking to their page.

**The switch and the permission:**
- **Employee appraisal,** a switch in the company's settings. Off: no
  score anywhere, not the column, the card or Home's top 3. Ratings
  themselves go on as now.
- **View employee appraisal,** a new permission, for the team or the
  whole company, as the others are. It shows others' scores: the column,
  their page's card, and Home's top 3 (for the whole company; a team's
  holder sees their team's top 3).

**Decided (the owner, 3 December, as recommended):**
1. **The switch, to start:** off, so nothing shows until the company turns
   it on.
2. **View employee appraisal, by the migration:** to every role holding
   Rate tasks or Rate obligations, at the same scope.
3. **One's own score:** with the switch on, everyone sees their own on
   their profile.
4. **The period:** This month and All time on the card; the column All
   time; the top 3 this month.
5. **Ranked only with enough work:** at least 3 counted in the month to be
   in the top 3, ties going to whoever has more.
6. **Owners** have no work, so they're left out of the column's sort and
   the top 3.

**The top 3 for everyone (decided, the owner approved it on 3 December):** the owner, 3 December:
"a switch to appear for the super admin and owners to allow the view of the
top 3 card in the dashboard for all users ... it starts with not showing
until it is switched on".
- **"Show top performers to everyone,"** under Employee appraisal in the
  company's settings, off to start, and only while Employee appraisal is
  on.
- **Who may change it:** the Super Admin and the company's owners (§7.3).
  Others don't see it.
- **On:** every employee's Home shows the company's top 3 this month, as
  the Admins' card does: names, percent and "62 points from 8 rated". Nobody else's
  score is shown to them; the column and others' pages still need View
  employee appraisal.
- **Not to clients** in their area, and not while the company has fewer
  than 3 ranked.

The implementation uses the dates ratings were given for the company
month. Unrated completed work has its own count. The Employees list sorts
all matching people before paging. The company-wide sharing setting is
effective only while Employee appraisal is on.

### 7.39 A daily series that fell behind (Done, #476, merged on 4 December)

The owner, 4 December, from the morning check: the overnight run makes one
next repeat per series a night, at the last one's deadline. A daily series
that fell behind (its last deadline days ago) gets one more past-due repeat
each night, so it stays as far behind as it was and never comes back to
today.

1. **Overnight, a series behind catches up in the same run:** after making
   a next one, if that one's deadline has passed too, the run makes the one
   after it, and so on, until the newest one's deadline is still ahead. Each
   missed one is made as it would have been, Pending, for the same people,
   so its work is still asked for.
2. **At most 31 in one run per series,** so a series months behind doesn't
   fill a list in one night; the rest come on the next nights.
3. **Its people are told once** for the series that night, not once per
   missed one.
4. **Built as** a loop in the overnight run around `stillToRecur` and
   `makeRepeat`; marking someone an owner (§7.3) is unchanged.
5. **Order:** next, before §7.34, since it affects live series now.

### 7.43 Picking a client's accountant, a permission of its own (Done, #534, merged on 12 December)

The owner, 10 December: "Edit clients and pick their accountant" is two
permissions. Today the picker sits inside the client's Tax position card,
which shows only to whoever holds See the tax position, so someone given
Edit clients without it can edit a client but never sees the picker.

1. **Two permissions.** `clients.edit`, "Edit clients", edits a client's
   details and HQ, as now. A new `clients.pick_accountant`, "Pick a client's
   responsible accountant", picks or changes who the client's people write to.
   Both at the company's scope, in the Clients area, each implying See
   clients. Neither implies the other.
2. **Who holds it on the day.** A windowed migration grants
   `clients.pick_accountant` to every role holding `clients.edit`, so no one
   loses what they do today; the built-in Admin role holds both. An Admin can
   then take either away from a role on its own.
3. **The picker, outside the tax position.** On a client's page, the
   Responsible accountant card shows to whoever holds the new permission,
   whether or not they may see the tax position; the tax figures stay behind
   See the tax position. Whoever may see the tax position but not pick sees
   who the accountant is, without the picker, as now.
4. **The routes.** `/api/clients/accountant` (GET the people who may be
   picked, PUT the pick) asks for `clients.pick_accountant` instead of
   `clients.edit`; still only where the company's package has the client
   portal.
5. **Words.** Both in English and Arabic, in sentence case, on the Roles
   screen and in the access report.
6. **Order:** after the Codex PRs now open are reviewed.
### 7.40 Summary cards for My Costs → Task Costs (Done, #519, merged on 10 December)

On 7 December, the owner shared two photos of My Costs. Expenses shows two
summary cards above its list. Task Costs shows the individual entries and
their payment status. Add the same two-card layout above the Task Costs list
so employees can see what they are still owed at a glance.

1. **Still to be reimbursed (لم يُرد بعد).** Sum the employee's remaining
   unpaid amounts across all pages in their company. Subtract amounts already
   covered by a cash advance and exclude amounts already reimbursed.
2. **Task costs recorded this month (تكاليف المهام المسجلة هذا الشهر).**
   Sum the original cost amounts by entry date in the company's time zone.
   Task payments store each member's current payment status and lack a
   dated reimbursement amount for every entry.
3. Reuse the Expenses cards and currency formatting in Arabic and English.
   Check mobile and right-to-left layout, zero totals, multiple list pages,
   and task costs covered partly or fully by a cash advance.

Deliver in a separate preview PR.

### 7.41 Changing the attendance policy while its payroll is open (Done, #521, merged on 10 December)

On 10 December, after reviewing #498, the owner set the rule: **the change
saved last wins from its date on.** Saving a policy change from a date
replaces the change on that date and every change that starts after it, so
from that date only the newest save applies. Changes that start before it
stay.

| Saved, in order | Days 1 to 30 |
|---|---|
| B from 10, then C from 20 | 1 to 9 as before, 10 to 19 B, 20 to 30 C |
| B from 20, then C from 10 | 1 to 9 as before, 10 to 30 C |
| B from 5, C from 15, then D from 10 | 1 to 4 as before, 5 to 9 B, 10 to 30 D |
| B from 10, then C from 10 | 1 to 9 as before, 10 to 30 C |
| B from 15, C from 20, then D from 1 | 1 to 30 D |

1. **Locked months.** The save is refused, and nothing changes, if any day
   from its date on falls in a payroll month that is approved or paid. It
   waits for an approval in progress (§7.4's lock on the company) first.
2. **Saying so first.** Before saving, the form names the changes it will
   replace: "This replaces the changes starting 15 Dec and 20 Dec."
3. **Nothing lost.** The audit entry keeps each replaced change's rules, and
   the rules before and after on the change's own date.
4. **Measured again.** Every day from the date is measured under the rules
   that now apply.
5. **What's new** has a line for everyone and one for the Super Admin.

Delivered with #498's work in my own PR.

### 7.44 What's new in two versions (Done, #520, merged on 10 December)

The owner, 10 December: "i want 2 versions of what is new - 1 for the
superadmins and the other for the ends users", and "i do not want to mention
the multitenant details to the end users like it appears now".

**Decided (the owner, 10 December):**
- **Two versions only:** one for everyone, one for the Super Admin. No
  separate view for a company's admins.
- **For everyone:** plain words about what people do and see. No companies,
  no switches a company turns on, nothing about how Nizmo keeps companies
  apart; that goes in the Super Admin's entries.
- **For the Super Admin:** the entries for everyone and the Super Admin's
  own, each with its PR numbers and the technical detail: migrations,
  permissions and who was given them, company switches and their defaults.
  Marked with a "Super Admin" badge, with radio buttons to show all, the
  entries for everyone, or the Super Admin's.
- **Always shown to the Super Admin,** even with "Show what's new" off.
- **Kept on the server:** the Super Admin's entries are sent by
  `/api/version` only to a signed-in Super Admin, and never reach the
  sign-in page or anyone else's browser.
- **From now on,** each PR adds its line for everyone, the Super Admin, or
  both, and each review checks for it. The Super Admin's entries are filled
  in from 30 November.

### 7.42 Paying back Employee Costs and Expenses (Done, #522 to #524, #526 and #536, merged 10 to 14 December)

On 7 December, the owner asked to replace **Mark all as paid** on Employee
Costs with **Pay back**, add **Pay back** beside each cost, offer custody
deduction on both costs pages even when it would make custody negative, and
add **Settle** to the Custody menu for negative balances. Company settings
would control which reimbursement methods are available and when a sole
method is applied automatically.

**What exists today**

- Employee Costs pays an employee's share of a task, or the task's unallocated
  remainder. Several cost entries can make up one share. A cost-name filter
  can show less than the full share. The bulk confirmation currently records
  payment against whole shares.
- Expenses already offers cash, the next payslip when eligible, and a
  deduction from available running custody with an optional cash remainder.
  The custody deduction cannot exceed the available running balance.
- Custody tracks a running balance and money reserved for a specific task
  or client. Its menu can record money given, a return, or a correction.

**Proposed workflow**

1. **Employee Costs:** replace the bulk action with **Pay back** and open a
   review screen styled like Expenses. Show who will be reimbursed, which
   unpaid costs are included, and totals per person and for the selection
   before confirming. Keep the existing payment scopes for bulk and row
   actions. Beside each payable cost, open the same review for that cost.
   Where a row groups several entries, show them separately so the payer can
   see which costs the confirmation covers. Pay exactly the selected costs
   and update the employee share only as its costs are covered. For older
   unallocated amounts, require a verified recipient before posting to a
   person's custody or payslip.
2. **Both costs pages:** offer **In cash**, **Deduct from custody**, and
   **In the next payslip**, subject to company settings and eligibility.
   Cash records money already handed over. Custody deducts from the person's
   running balance and previews the balance after payment, even if it is
   negative. Use a separate reimbursement entry linked to the paid cost.
   Leave task- and client-reserved cash in its own balance. Keep optional
   custody-and-cash splitting in the manual dialog when both methods are
   enabled, with the split explicitly confirmed. The payslip option names
   the eligible payroll month and shows **Queued for payslip** until paid.
3. **Company reimbursement methods:** one shared company setting for
   Employee Costs and Expenses, confirmed by the owner. Choose one or more.
   Start existing
   companies in manual mode with their currently available methods, and
   apply changed settings to newly payable costs. For Expenses the proposed
   trigger is expense approval. For Employee Costs it is the point when a
   cost becomes payable under its task's existing workflow. Opening or
   refreshing a list must not move money.

   | Company selection | Behavior on both costs pages |
   | --- | --- |
   | In cash only | **Pay back** remains a manual confirmation. |
   | Deduct from custody only | Automatically post the full unpaid amount to running custody when it becomes payable. |
   | In the next payslip only | Automatically queue the unpaid amount for the next eligible open payslip when it becomes payable. |
   | Two or three methods | **Pay back** opens a manual choice of the selected methods. |

   Offer custody only where the company uses Custody, and payslip only when
   payroll is available for the recipient. If an automatic method cannot
   apply, keep the item unpaid, show the reason, and wait for an authorized
   decision. Existing unpaid costs stay available for manual review after a
   settings change, and existing payments and payslip entries stay in history.
4. **Custody → … → Settle:** show the outstanding amount when the running
   custody balance is negative. A negative balance means the company owes
   the employee. Recommend enabling settlement for whoever already manages
   that person's custody, and recording the amount the company actually
   handed over. Default to the full amount needed to bring the running
   balance to zero. The owner approved partial settlement. It reduces the
   amount due and leaves the rest available to settle later.
   Record it as its own custody entry, linked to the recipient, and keep
   positive custody returns on their existing action. Show negative balances
   as **Company owes**, separate from cash employees still hold.
5. **Acceptance checks:** cover exact item and recipient, filter and batch
   confirmation, positive and negative running custody, separately reserved
   cash, payroll closing during a request, employees who leave, and the end
   of contract settlement. Keep payment history and existing payment
   permissions. Recheck the amount, method and eligibility at confirmation
   and ensure retrying cannot book the same cost or settlement twice.

The owner confirmed one shared company setting and partial cash settlements,
then asked to start. Deliver in preview slices. PR #499 adds expense
deductions into negative running custody and cash settlement. Employee Costs
payment selection and enforcement of one shared company setting, including
automatic methods, follow separately.

**Custody at a contract's end (the owner, 10 December, reviewing #499).**
Where the company has Payroll, the final settlement pays what it owes in
custody: when ending a contract, a negative custody balance (what the person
holds for tasks and clients counted against it) is added to what the
settlement pays, as its own line, "Custody the company owes". Ending the
contract records it as a custody settlement, so the balance comes to zero and
the person can be deleted later. It is checked again as the contract ends,
like the expenses, and refused as changed if it moved. Without Payroll, the
balance stays and is settled in cash with **Settle**.

**Custody for a task or a client, a switch of its own (the owner, 10
December).** Giving custody for a specific task or client (§7.9) becomes a
company setting, on the Custody card beside the Custody switch, and starts
off for every company. In production on 10 December no company had used it:
no entries and no money held for a task or a client. While it's off, Give
custody offers only the running balance, and the server refuses an entry
for a task or a client. It can't be switched off while anyone holds money
for a task or a client; that money is returned or moved first. What's
already held keeps working as it does: spent on the task's costs, moved
with a copied task, returned.

### 7.45 Record expiry on Home (Done, #527, merged on 11 December)

Built by Codex in #502, which named it §7.43 by mistake (§7.43 is the
client-permission split); the owner asked for the fixes on 11 December.

**Decided (the owner, 11 December):**
- **A "Record expiry" card on Home** for anyone holding View records, on the
  overview, a team's home and one's own home, with two numbers that link to
  Records: **Expiring soon** and **Expired**. It shows only while either is
  above zero.
- **Expiring soon:** a record with a reminder counts from its reminder day
  until its expiry day; a dated record with no reminder counts on its expiry
  day. **Expired:** past its expiry day. Each by the record's company's own
  calendar day. Records of archived clients aren't counted. (Since 26 December,
  expiring soon is within 30 days, whatever the reminder: §7.73.)
- **On Records:** two filters for these lists, "Reminder due" and "Expired,
  active clients only", beside the existing 30-day ones. A row in them shows
  how far its expiry is ("Expires in 3 days", "Expired 5 days ago") under
  the date, never joined to it with " · ". (Four choices since 26 December:
  §7.73.)
- No database change.

### 7.46 Client expenses billed on a client's statement (Done, #528 and #543, merged 11 to 14 December)

Built by Codex in #503; the owner asked for the fixes on 11 December.

**Decided (the owner, 11 December):**
- **Client expenses, under Costs:** money the company spent for a client,
  with a fee charged to the client that may be 0. It bills the client only:
  nobody is paid back, and custody and payroll aren't touched.
- **Approved first:** a client expense reaches the client's statement once
  it's approved, as one line with the expense, the fee and their total.
- **Corrections after approval:** under a company setting, "Allow
  corrections after approval", off unless turned on; each keeps the old
  amounts and the reason, never pruned from the audit log.
- **Issuing a statement** saves a fixed, printable copy, with its receipts
  and logo kept, and locks the client expenses on it. Collecting uses the
  existing Collect charges.
- **Two permissions of their own:** Record client expenses and Approve
  client expenses, for the whole company. Their migration gives each to the
  roles that could do it before (Record: Set charges, or Add own expenses
  with every client to see; Approve: Approve expenses and View charges, both
  for the whole company), so nobody gains or loses anything when it ships.
- **Mockup:** the Client expenses tab and issuing a statement were built
  without one; they're on the list for the mockup review after the plan.

### 7.47 Bonuses and deductions in a fixed EGP amount (Done, #529, merged on 11 December)

Built by Codex in #504; the owner asked for the fixes on 11 December.

**Decided (the owner, 11 December):**
- **Days or EGP:** Add bonus and Add deduction ask for the amount type, as
  radio buttons: Days, as before and the default, or a fixed amount in EGP.
  Only one added by hand may be in EGP.
- **On the payslip,** each adjustment is a line of its own; a line in days
  shows the days and what they come to.
- **Undoing one** takes off exactly what it added, in its own unit, from its
  own month. Adding or undoing one waits for a payroll approval under way,
  and is refused in an approved month.
- **Notices show numbers in the reader's digits:** Arabic digits in Arabic,
  for every notice, as times already are (#509).
- **Existing adjustments** are in days; approved payslips aren't touched.
- **Final settlements** take that month's bonuses and deductions too, in
  days or EGP: the owner asked for it on 11 December, in its own PR after
  this one.

### 7.48 A final settlement takes the month's bonuses and deductions (Done, #530, merged on 11 December)

Asked for by the owner on 11 December, after #504 (§7.47).

**Decided:**
- **What it takes:** the leaving month's bonuses and deductions in force, in
  days or EGP, whatever made them, as the month's payslip would. Days are
  valued at the rate in force at the month's end, however many days were
  worked, as on a payslip; one that comes to nothing isn't shown.
- **Against what was paid:** where the month's payslip was paid, it had them
  in what it paid, so they come off again with it and nothing is paid twice.
- **Payroll deductions** are taken of the pay after them, as a payslip takes
  them of its net so far.
- **None for an owner's month,** with no pay to add them to.
- **Shown and kept:** each is a line on End contract, the settlement
  statement and its email, named by its reason or as Bonus or Deduction, with
  its days where it was in days. The settlement keeps each as it was taken.
- **Changed meanwhile:** one added or undone while End contract was open,
  ending is refused and End contract works it out again, as for payroll
  deductions.

### 7.49 Month and year shortcuts in the date picker (Done, #531, merged on 11 December)

Built by Codex in #505; the owner asked for the fixes on 11 December.

**Decided:**
- **The calendar's title is two buttons:** the month opens a grid of the
  twelve months, the year a list of the years around it, with earlier and
  later pages for the rest. The arrows still step a month at a time.
- **Moving, not choosing:** picking a month or a year only shows it; the
  date picked, or a range half chosen, stays as it was.
- **Limits hold:** months and years outside a field's earliest and latest
  dates can't be picked, and the arrows stop at them.
- **Everywhere the shared calendar is used:** one date, a range, and a date
  and time.
- **Mockup:** built without one; it's on the list for the mockup review
  after the plan.

### 7.50 Task requests in place of General requests (Done, #532, #544 and #549, merged 11 to 17 December)

The owner's call on 11 December, reviewing PR 506 (Codex): General requests
had been sent once and weren't used, so new ones are closed and a request for
a task takes their place. Existing General requests stay readable.

- **Asking:** whoever holds Create task requests (own) asks for a task: a
  title, a description, and optionally a client, fees and expected cost.
- **Deciding:** whoever holds Approve task requests, for their team or the
  company, can change what was asked, approve it, or reject it with a reason.
  The person who asked is told either way.
- **Creating the task:** an approved request waits under Ready to create for
  whoever may add tasks for it. The task form opens filled in from it; the
  task is saved and linked to the request at once, so only one task comes of
  it.
- **Fees and Expected cost** on every task are for reference only and change
  no total. Existing tasks start at zero; a transferred task keeps both.
- **Who holds what when it ships:** Create task requests goes to every role,
  as anyone could send a General request before. Approve task requests goes
  to the built-in Admin role only, for the whole company; the owner gives it
  to any other role in the role editor.
- **Mockup:** approved on canvas KwRyaaZ6ZfZ7yeWRRX5TAf and built to it
  (14 December). One list filtered by where a request stands: Waiting for
  review and Ready to create, each with its count, then Created, Not created
  and Rejected. Each card shows who asked and when, the client or "No client
  yet", and the fees and expected cost. Reviewing names the person who asked,
  puts the client and the money side by side, rejects with a reason, and says
  what happens after approving. Asking shows the person's own requests under
  the form, with any reason.
- **Not created:** whoever may make the task can close an approved request
  that no task will come of, with a reason; the person who asked is told, and
  no task can be made from it after.

### 7.51 Cash accounts and Hold custody (Done, #533, merged on 11 December)

The owner's call on 11 December, reviewing PR 507 (Codex), with the mockup
approved the same day: custody is paid from somewhere, and only people whose
role may hold custody are given it.

- **Cash accounts:** a company keeps cash accounts (petty cash, a bank, a
  safe), each with its balance, the roles that may use it, and every movement:
  an opening balance, top-ups, adjustments, custody paid from it and
  reversals. Whoever holds Manage cash accounts adds accounts, tops them up,
  adjusts them, reverses a transfer and chooses who uses each one.
- **Pay from:** Give custody asks where the money comes from: a cash account
  the giver's role may use (with Use cash accounts), or the giver's own
  running custody. A transfer from an account needs a note of what it's for.
  The form shows what's left after it; a source can go below zero, with a
  warning first. Giving custody credits the recipient even when their
  running balance remains negative. The form shows the projected recipient
  balance separately from the projected funding balance.
- **Hold custody** (a permission of its own, for one's own): only someone
  whose role has it can be given custody, and only a giver whose role has it
  can give from their own custody. Without it, a person never holds custody.
- **Reversing** a transfer from an account puts the amount back in the
  account and takes it from what the person holds, for a task or client
  first, then running custody. It's refused if they no longer hold all of it:
  a balance below zero means the company owes them (§7.42), which a reversal
  must not invent. What the company owed them already as they were given it is
  the exception: that part paid the debt and was never held, so taking it back
  only has it owed again. Rolling custody back (§7.66) follows the same rule.
- **Kept from before:** the check that a giver may give custody to that
  person, §7.42's rules for custody below zero and settling it, and §7.42's
  switch for custody for a task or a client.
- **Who holds what when it ships:** Hold custody goes to every role, so
  nobody loses custody they could be given before. Use and Manage cash
  accounts go to the built-in Admin role only, for the whole company; the
  owner gives them to any other role in the role editor.

### 7.52 Individual submissions and selected resubmissions (Approved 12 December. Done, #538, #542 and #546, merged 13 to 17 December)

- **First hand-in.** Every current task or obligation assignee submits their
  own part. Files and notes are optional and stay attributed to the person
  who supplied them. Each hand-in has its own timestamp. While anyone is
  still due, the item remains In progress and shows who has and has not
  submitted, for example 2 of 3. The last required hand-in sets Pending
  confirmation and notifies the reviewer once.
- **Sending back.** Extend Return to In progress from §7.37. The reviewer
  selects at least one current assignee or uses Select all. Only selected
  people must submit again. Everyone else's hand-in still counts, and
  previous hand-ins and files remain in history. The reason is required,
  and the people selected receive it with the deadline.
- **Adding people while corrections are open.** A reviewer can ask other
  assignees to resubmit from the same return flow while the item is In
  progress. Their requests are added to the outstanding requests. The
  people already redoing the work stay on that list and keep their work.
  Once the item is back in Pending confirmation, start a new return if
  needed.
- **Deadline in the return dialog.** If the effective deadline has arrived
  or passed, require a future deadline in the same dialog, including when
  adding someone to an open round. Save the deadline and resubmission
  requests together. When the date is still ahead, keep it. The deadline is
  for the whole occurrence, including for people already redoing the work.
- **Extending time alone.** For an overdue item still In progress, someone
  with Extend deadline can use that action on its own. It changes the shared
  deadline without changing who must submit again or which hand-ins count.
  Work still missing after the deadline stays In progress and overdue.
  Keep the actual hand-in time and mark a late hand-in accordingly.
- **Assignment and existing work.** On a reassignment, the current
  assignees determine whose hand-ins count. A new assignee must submit.
  Keep the previous assignee's hand-in in history and log the assignment
  change. Preserve items already in review or completed at rollout without
  inventing individual historical hand-ins. Preserve the scope, self-return
  and paid-task restrictions from §7.37 and the original schedule of
  repeating obligations.
- **Verification.** Check single and multiple assignees, simultaneous final
  hand-ins, retries, returning one or all, adding someone to an open round,
  overdue returns, extending the deadline on its own, and reassignment.
  Deliver in a separate PR after #537.
- **Handing a task over (14 December, the owner's call after reviewing
  #538).** One of its people transferring it hands in their own part only:
  the task stays In progress for the others and goes to Pending
  confirmation with the last hand-in, as a submission does. Someone who
  isn't one of its people hands the whole task in as it stands, as before.
  Edit task stays in the header beside Request resubmission while a round
  is open.

### 7.53 Nested tasks on one page (Approved 12 December. Done, #539, #540 and #546, merged 13 to 17 December)

- **Start with an existing task.** Add task opens the usual task creation
  fields below the task cards. Saving the first additional task creates the
  group around the original. Cancel or failed validation leaves the original
  as it was. The group title and first creation date come from the original.
- **One page.** The original appears first and the linked tasks follow as
  cards on the same scrollable page. Approved task cards start collapsed and
  show their title and status. Tapping their headers expands details in place.
  Open tasks start expanded. Several cards can be open at once. Add task
  opens the form on this page, and each task's existing actions and details
  belong inside its own card, including hand-in, review, notes and files.
- **Parallel work.** Several linked tasks can be In progress together. Each
  has its own assignees, deadline, submissions, and approval. Adding a linked
  task uses the existing Create task permission and rules. Viewing the group
  does not grant permission to see or act on another task.
- **Finish the group.** Finish nested task is available only when the
  original and every linked task are approved. While an approval is missing,
  show how many still need approval where the viewer can see all of them.
  The current approval decision counts even when the task is awaiting its
  rating. The group stays In progress after the last approval until someone
  chooses Finish. Use the existing review scope for every task.
- **Finish confirmation and timestamp.** Confirm on the group page. Check
  the latest members and approvals when saving. If a task was added or
  returned and still needs approval, keep the group In progress and show
  what changed within the viewer's access. Otherwise, record who finished
  it and when. Field 3 shows In progress while open and the finish date and
  time after confirmation. A finished group remains readable, with
  expandable task cards and their individual approval history.
- **Verification.** Check the initial save and cancel, access to mixed-scope
  groups, parallel work, collapsed cards, inline submission and approval,
  a stale finish, and repeated finish requests. Deliver in a separate PR
  following #538.

#### Tasks list follow-up (Approved 13 December. Done, #540, merged on 13 December)

- Show one expandable list item for a nested group, including on mobile.
  Use the actual preview's Tasks page as the visual reference. Mark the group
  with a violet outline, link icon, and Nested task label.
- Keep the original task name, creation date, and finish status at the top.
  While work is open, show In progress. After someone finishes the group,
  display the recorded finish time.
- Expand the group to see its tasks, approval count, individual statuses,
  and assignees. View nested task opens the existing group detail page.
- Apply task filters within the viewer's scope, group matching tasks before
  pagination, and only show details for members the viewer can see.

### 7.54 Backups from an encrypted Drive mirror (Done, #541, merged on 14 December)

Supabase egress went past the free plan's 5 GB in the cycle from 22 November
to 22 December because every backup run downloaded the whole app-assets
bucket (about 585 MB) onto a fresh runner. The owner agreed this layout on
14 December.

- **Mirror.** `assets-mirror` in Drive is an encrypted (rclone crypt) copy of
  the bucket as it is now. Each run syncs it from Supabase, downloading only
  new and changed files. The key is the existing `AGE_PRIVATE_KEY` secret.
  Names of files and folders inside are encrypted; the top-level folder
  names and dates stay readable.
- **daily.** One folder per run, named for its Cairo date and time, such as
  `daily/2026-12-23_0317`. It holds the dump, the encrypted list of files the
  bucket held, and `assets-changes`, the files that run changed or deleted.
  Folders older than 7 days are removed at the end of each run.
- **weekly and monthly.** On Sundays and on the 1st, the run also writes
  `weekly/<stamp>` or `monthly/<stamp>`: the dump and a full copy of the
  assets made inside Drive from the mirror, with no Supabase egress. The
  newest 4 weekly and 3 monthly are kept.
- **manual.** The force backup button sends `destination: manual`. The run
  writes `manual/<stamp>` with the dump and a full copy from the mirror. The
  newest 3 are kept.
- **Restore.** The restore picker lists dated folders from daily, weekly,
  monthly and manual, newest first, and flat backups from before this layout
  until they age out. Restoring a date loads its dump and makes the bucket
  match that date: a daily date is rebuilt from the mirror and the changes
  kept since it; the others come from their full copy. Files added after
  that date are removed. The restore stops before touching the bucket if any
  file on the date's list can't be rebuilt. The safety snapshot before a
  restore goes the same way, into `prerestore/<stamp>`; the newest 3 are kept.
- **First run.** The first run downloads the whole bucket into the mirror,
  so it runs after the quota resets on 22 December. The backup workflow was
  disabled in GitHub's Actions tab on 14 December and is enabled again there
  (Backup to Google Drive, Enable workflow) on or after 22 December. Until
  then System Health shows the backup as late.
- **Privacy page.** /privacy states the new windows, and the old ones for
  copies made before this layout.
- **Verification.** `lib/backup-workflow.test.ts` and
  `lib/backup-folders.test.ts`; the scripts in `scripts/backup` were run end
  to end against local stand-ins for Drive and the bucket (backups on three
  days, a weekly and a manual copy, restores of each, a run that stopped
  halfway, and the prune).

### 7.55 Requests and Task requests in the side bar (Done, #547 and #555, merged on 17 December)

The owner asked on 14 December for Task requests to sit under Requests in
the side bar, as one list with the filters the other pages have, with the
weekday beside each date, and for whoever may review a task request to be
told it's waiting. The mockup is page 7LNsohnhmyYtoRLwpaTMjz.

- **Side bar.** Requests folds open. Folded, it shows the two counts added
  up. Open, it shows Requests, with its own count (what waits under To
  review), and Task requests, with its own (what waits for a review the
  person may give, and approved requests ready for a task they may make).
  It's open on either page, and Task requests is the page chosen on its own
  address, not Requests. Task requests shows for whoever may ask, review or
  make tasks, in a company with Tasks. `/api/requests/waiting` answers both
  counts.
- **Task requests page.** One list, newest first, with a badge for where
  each stands. A filter bar like the other pages': search by title, client
  or who asked, status (all by default, with the waiting and ready counts),
  and the days it was sent between, as the company's calendar has them.
- **Weekday.** Each task request's date, and the dates on the Requests page
  and in a request's details, show their weekday ("Mon, 7 Dec 2026",
  «الاثنين، ٧ ديسمبر ٢٠٢٦»). Other pages keep theirs as they are for now.
- **Notice.** Sending a task request tells the company's reviewers and the
  asker's team leader, where their role reviews a team's, as an ordinary
  request does (`TASK_REQUEST_NEW`, opening the request). Not the asker.

### 7.56 No Rate later on the rating card (Done, #548, merged on 17 December)

The owner asked, on 14 December, for the «التقييم لاحقًا» (Rate later)
button to go from the rating card at the top of a task's or an
obligation's page.

- **The card** has Send ratings only, for whoever may rate it, the Super
  Admin as before. Work left unrated stays Awaiting rating, with the card
  at the top of its page and in the Waiting for your rating count, until
  it's rated.
- **Gone with it:** the Rate later note with Rate now, the two
  `rating/later` routes, `RatingService.later`, the page's `mayDefer` and
  `later`, the `RATING_LATER_NOT_OFFERED` refusal, and the four
  translations used only there.
- **Kept:** the `RatingLater` table and the morning cron. Rows asked for
  before this shipped still get their one reminder the next morning and are
  then removed; rating, reverting or deleting the work removes them too.
  Once none are left, the table and the cron can be dropped in their own
  change with a migration.
- **Not touched:** the company's Rating optional settings (§7.36).

### 7.57 Excluding someone's work from rating (Done, #550, merged on 17 December)

The owner approved the mockup "Nizmo: استبعاد التقييم" on 14 December, after
its reason field and its Rate later button were taken out, and asked for it
to be built.

- **On the rating card.** Under each person's scale there's an Exclude rating
  button, with a line saying it's for work that shouldn't count for them.
  Pressed, their score reads 0 / 0 with an Excluded badge, the 1 to 10 scale
  is greyed out and can't be used, tags and the note are hidden, and the line
  says it's recorded as 0 of 0 and doesn't count in their performance. The
  same button then reads Undo exclusion and puts the scale back, empty. There
  is no reason field. An excluded person counts as rated for Save ratings.
- **Kept.** `WorkRating.excluded` (migration
  `20270328000000_work_rating_excluded`). An excluded rating is kept as 0
  points with no tags and no note; the table's checks allow 0 only when
  excluded, and nothing else with it. Nothing is added to the person's
  points.
- **Shown after.** The work's page shows the person at 0 / 0 with a hatched
  bar, the Excluded badge, "Doesn't count in [name]'s performance." and who
  excluded it and when. The person is told their work was excluded from
  rating and doesn't count in their performance.
- **Performance.** Excluded ratings are left out of the appraisal score, the
  month on Home, the employees list sorted by performance and Home's top 3,
  both from the points and from the count. The appraisal card says how many
  were excluded, and the latest work lists one as "Rating excluded · 0 / 0".
- **Not changed.** The company's "Rating is optional" setting, and the Tasks
  list, which shows no scores.

### 7.58 A code in six boxes (Done, #551, merged on 17 December)

The owner approved the mockup on 14 December (canvas
BNsWdMsm3WLymG9dEev9Tx) and asked for it on every code Nizmo asks for.

- **Where.** Signing in, with a code from the authenticator app or one
  emailed; the step-up dialog before a high-risk action; setting up two
  factor; verifying an email; and a new password's code. One building
  block, `components/ui/CodeBoxes.tsx`, in place of each one-line field.
- **Typing.** Six boxes, one digit each, left to right in either language.
  A digit moves the focus to the next box; Backspace in an empty box goes
  back and empties it; the arrow keys, Home and End move between boxes.
  A code pasted into any box, or filled in by the phone from its message,
  fills them all, "123 456" and Arabic digits too.
- **Sent by itself.** Once the sixth digit is in, the form is submitted as
  its button would, with no press. The button stays, as does Enter. After a
  wrong code, typing it again from the first box sends it at the sixth; a
  single digit put right in the middle of a full code waits for the button.
  A new password's code doesn't send itself: the passwords come after it.
- **Motion.** A box settles in as it's filled, the box being typed in
  glows, the boxes rise in turn while the code is checked, a wrong code
  shakes the row with what's wrong under it, and a right one turns the
  boxes green with a check and "Verified" for half a second before what it
  opens goes on. With "reduce motion" the colours stay and nothing moves.
- **Not changed.** What's checked, what's sent and what the server answers.
  Remember this device, Email me a code instead and the other ways on stay
  where they were.

### 7.59 Roles and access out of the app, and the side bar's foot (Done, #552, merged on 17 December)

The owner sets each client company's roles with it when the contract
starts, and anything after that comes to the owner by mail or phone, so
nobody used Roles and access. On 14 December the owner chose to take it out
of the app altogether, and picked the side bar mock-up's E for the foot.
The same day, on a call, the owner widened it: every way of asking for a
role, or reviewing who holds what, goes too, with its tables. Whoever
holds Assign roles sets a role directly, so the asking was a step nobody
needed.

- **What went.**
  - The company's Roles and access page (`/dashboard/roles-and-access`)
    and its side bar item, with `lib/roles-and-access.ts`.
  - Access reviews (§6.14 of `ROLES_PLAN.md`): the Super Admin's page and
    side bar item, the company's switch on the roles card, its routes,
    its daily job, its service and the notice to the company.
  - Role change requests (§6.9): the Super Admin's page and side bar item,
    its routes, its service and its notices.
  - Asking for a role from an employee's profile, or when adding an
    employee (§6.12): the button and its dialog, the "role" kind on the
    Requests page, its routes, its daily reminder, its service and its
    notices. Adding an employee no longer offers a role to whoever can't
    give one.
  - The permissions Ask for a role (`employees.request_role`) and Answer
    access reviews (`employees.review_access`), retired in
    `lib/permissions/catalogue.ts` with their codes (10 and 95) never
    reused.
  - Their words in both languages.
- **The database.** `20270330000000_access_reviews_removed` takes both
  permissions off every role (each role that lost one reloads) and every
  template, deletes the eight kinds of notice these features sent and
  their two jobs' heartbeats, then drops `AccessReview`,
  `AccessReviewLine`, `RoleChangeRequest` and `RoleRequest`, the company's
  three access review fields, and their four types. What they held is
  gone, as the owner chose. Run again, it changes nothing. A preview runs
  it on "nizmo dev", which every preview shares, so after this preview the
  others there lose these tables too; production gets it on merge.
- **What stayed.** Who may do what is decided as before: the permissions
  engine, the checks on every route and page, setting a role directly
  with Assign roles (acting roles included), role templates, the Super
  Admins and Who can pages, and the Requests page with its other kinds.
- **Old links.** The Role requests page's old address and its Changes and
  Reviews tabs open the home page. A notice that named Roles and access
  is a row with nowhere to go on the bell's panel, rather than a page
  that isn't there.
- **The foot (E).** Settings folds open on Company settings and Saved
  lists; About Nizmo, under it, holds What's new, the privacy policy and
  the terms, with the version at its end (`DESIGN.md` §5.1).

### 7.60 Password rules and the first sign-in (Done, #554, merged on 18 December)

The owner approved the plan and its mockup on 15 December (canvas
JS3QuNtiHwaKyjMwCpGTzd).

- **The rules.** A password someone chooses for themselves has at least 8
  characters, an English capital, an English small letter, a number and a
  symbol, and isn't the password the account has now. No rule about the
  email. Written once, `lib/password-rules.ts`, for the server and the
  screens alike.
- **Where.** The first sign-in's change, Security settings' new Change
  password card, one's own password on the profile, Forgot your password,
  and the client's area: its invitation, Change password and Forgot your
  password. A password someone else sets (Add employee, a profile, a
  temporary one, a new Super Admin) stays 8 to 72 characters only: it's
  temporary, and they choose their own at their next sign-in.
- **The list.** Under the new password, each rule is ticked as it's met
  while they type, with the password asked twice. A rule still not met
  after Save is in the error's colour, and one line under the field says
  the list isn't all met. Save stays on, as on every form (§5.3). "Not the
  current password" is ticked where the form asks for the current one;
  elsewhere the server says it, keeping a Forgot your password code good.
- **The first sign-in.** The email is verified first, then the password is
  chosen (proxy.ts: the email's gate before the password's). Each page
  says "Step 1 of 2" or "Step 2 of 2" above its title, with Sign out.
- **Everyone once.** Every one of the company's people, Admins and Super
  Admins included, chooses a new password at their next sign-in: the
  migration `20270331000000_everyone_sets_own_password` asks it and signs
  everyone out, so it's done from a fresh sign-in. A new employee, Admin or
  Super Admin is asked too. A client's people aren't asked: their next
  password follows the rules.

### 7.61 Recurring client fees (Done, #557, merged on 17 December)

The owner decided every part on 17 December, on a call, with the plan and
its mockup (canvas QNBiFTAsg4fnNuPDvSyHJa). A fee the office charges a
client on a schedule, such as monthly bookkeeping, is set once and posted
by itself after that.

- **Where.** Add fees, beside Add client expense at the head of Costs, for
  whoever may record client expenses. Its dialog asks for the client, the
  amount in EGP, the cost's name, how often (once, monthly, every three
  months, every six months, yearly), the day it's added, from 1 to 28,
  and whether it starts this month or next. A line under it says when the
  first fee is added and when the next ones follow.
- **Each fee posted.** A row on Client expenses like any other: the amount
  under Fee charged to the client, "—" under Expense, a Recurring fee badge,
  and the system as who recorded it. It is stored with an expense of 0, a 0
  allowed on these rows only. Totals and statements are unchanged.
- **Recurring fees.** A section under the table lists each schedule with its
  next date and its state (active, pending approval, paused, rejected or
  done), with Edit and Pause, Resume on a paused one, and Approve and Reject
  for whoever may approve.
- **Approval.** A schedule is approved once, when it's made; each fee it
  posts after that needs no approval. Approving is a permission of its own,
  Approve recurring fees (`client_fees.approve`, code 121, company-wide,
  implying View charges, catalogue v32). The built-in Admin role holds it,
  and its migration gives it to every role holding Approve client expenses
  company-wide. Whoever holds it starts a schedule active when they save it.
- **When it's added.** Days 1 to 28 only, so the day exists in every month,
  with no Last day of the month. Starting this month on a day already passed,
  or today, adds the fee at once with that day's date; on a day still to
  come, it waits for that day. A daily job at midnight Cairo time
  (`/api/cron/client-fees`) adds every active schedule that has come due and
  moves it to its next date, in one transaction; a night it missed is added
  the next night with its own date, and a unique (schedule, date) stops one
  being added twice. All dates are Cairo days.
- **Editing.** The amount, the name and the day apply to fees still to come;
  a fee already posted is put right with Correct, as today. A schedule
  edited by someone who can't approve it waits for approval again.
- **Pausing.** Pausing stops the fees to come and leaves the posted ones.
  Resuming carries on from the next date, without adding the months it was
  paused. There is no end date: a schedule ends when it's paused or its
  client is archived. Archiving the client stops it, and only then is its
  creator sent a notice; no notice is sent for each fee posted.
- **The record.** Making, approving, rejecting, editing, pausing, resuming
  and stopping a schedule, and each fee posted, go in the audit log.

### 7.62 Renewing an expired record (Done, #558, merged on 17 December)

The owner decided every part on 17 December, on a call, with the plan and
its mockup (canvas SpZauxfW2XyZffptoMaFYN).

- **The button.** Renew, beside a record's Expired or Expiring soon badge,
  for whoever can see the record and may create task requests, whether or
  not they're the client's accountant. Never for the Super Admin, whose work
  is the system, not a company's day-to-day.
- **The request.** Renew opens the task request form, linked to the record,
  with its client and a title from the record. It goes to Task requests to be
  reviewed like any other, and the record shows a renewal request pending.
- **Approved at once.** Any task request, not only a renewal, is approved
  when it's sent by someone who may approve task requests.
- **The task.** Once approved, Create task follows the usual task request
  flow: whoever may create tasks from approved requests creates it, the
  approver too if they may, and picks who does it and by when. It's never
  made by itself. The task stays linked to the record.
- **Closing it.** Whoever closes it and holds Add records and sections, and
  edit records picks one of two:
  - *Document issued*: the new expiry date and the new file, both required.
    The new file becomes the record's current one; the old one is kept with
    the record as an earlier version, never deleted. The record is updated
    at once.
  - *Not issued yet*: the task closes and the record shows Awaiting issue,
    with Complete renewal on it.
  Whoever closes it without that permission hands it in as any task, with
  no choice, and the record shows Awaiting issue too.
- **Complete renewal.** On a record awaiting issue, for whoever holds Add
  records and sections, and edit records and can see the record (never the
  Super Admin): the new expiry date and the new file, both required, with
  the file kept as above.
- **Permissions.** Adding and editing records stay one permission.

### 7.63 Moving a task to other people in place (Done, #561 to #563, merged on 17 and 18 December)

A transfer moves the same task, where it used to send the original for
review and make a copy. Built in three PRs.

- **The task (#561).** Costs, check-ins, files and comments stay on it under
  whoever made them, and its log says who moved it, from whom, to whom, with
  an optional reason. People taken off are kept as former assignees. A task
  past its deadline needs more days, given in the transfer dialog. An empty
  transfer is refused, only a pending or in-progress task can be moved, and
  only people at work can be added.
- **A removed person's part (#562).** Each person taken off hands in their
  own part. Whoever may review their work approves it, which makes their
  costs payable, returns it with a reason, or closes it for them. The task's
  approval waits for any part with costs still to pay.
- **The screens (#563).** Someone taken off sees the task read-only with a
  Your part card, and the reviewer a Former assignees card. Task costs are
  paid only from Employee costs on the Costs page, no longer from inside the
  task.

### 7.64 Notices, lists and the Costs page (Done, merged on 17 and 18 December)

- **Notices (#553).** A task's notice opens the task itself, and a rating's
  opens its rating card. New notices: approved or rejected, handed in to its
  reviewers, waiting for a rating, a lateness deduction, and deleted.
- **Requests page (#555).** Its Task requests button goes, as the side bar
  has the page (§7.55).
- **Corrections history (#559).** The history of a client expense's
  corrections has a Close button.
- **Page numbers (#560).** The three dots in every list's pager open a box
  to type a page number.
- **Paid costs (#564).** Employee costs keeps paid task costs after what's
  still due, marked Paid with how and when, or Scheduled.
- **Client expenses (#565).** The same filter bar as the other Costs tabs,
  with a search.
- **Filters (#566).** The filters with many options have a search box, on the
  list the owner approved on 18 December.

### 7.65 Client portal round 2 (Done, #574 to #579, merged on 20 and 22 December)

Its plan, decisions and own change log are in
`CLIENT_PORTAL_ROUND_2_PLAN.md` (#567, merged on 19 December). Codex built
its six steps in #568 to #573, and each was merged with its review's fixes:
statements (#574), notifications (#575), documents (#576), seeing the portal
as the client does (#577), two-factor for the clients' people (#578) and a
mobile number for every employee (#579).

### 7.66 Delete, the audit log, rollback and the client page (Done, #586 to #588 and #594 to #600, merged from 23 to 26 December)

**Status:** the owner decided the points below on a call on 23 December,
then reviewed the plan part by part and confirmed it the same day. It was
built in the ten PRs under Order, all merged on the owner's word. The readable
copy is doc 3TZLLFpRCAoKUdT7XJdNAa.

**Decided:**

| Point | The owner's answer |
|---|---|
| An employee deleting their own expense before approval | No permission needed |
| Whoever recorded a client expense deleting it before approval | No permission needed |
| Deleting someone else's entry before approval, client expenses included | A new permission, given to whoever the owner picks |
| After approval | Nobody deletes. A Super Admin rolls it back to Pending approval, then it's deleted as usual |
| Every rollback | A message saying what will happen, a written reason, and a two-factor code |
| How long the audit log is kept | 90 days for everything, money included |
| A recycle bin | Not in this plan |
| Lists on a client's page | 5 to a page |
| Deleting an employee for good | Super Admin only |

- **Delete.** Withdraw becomes Delete on every screen, after a confirmation.
  The new permission is one, for the whole company, given to no role by
  itself, and never allows a rollback. A rejected expense is deleted only
  after its rejection is rolled back. An expense's receipt is erased with it;
  the audit log keeps its amount, description, date and whose it was. A
  recurring fee is deleted with the permission, before approval and before it
  posts anything. A task's cost is still deleted from its task, while the
  task is in progress.
- **The audit log.** Each act writes one line with its company, who did it,
  the values before and after, what it's linked to, and whether it can be
  rolled back. The acts missing today are added, money, contracts and
  requests first, and a test stops a PR that adds an act without a line.
- **Rollback.** A button on the act's own line in the audit log, for the
  Super Admin only, closed with its reason where it can't be done. The
  server checks the state again and does it all at once, or refuses if the
  item has changed since. The rollback gets a line of its own, linked to the
  first. Money goes back as a reversing movement, never by erasing one. It
  can be done for 90 days from the act, and closes earlier once a payroll is
  approved or a statement issued. Approving a payroll, ending a contract and
  deleting can't be rolled back.
- **A client's page.** Tax position, portal accounts, locations, charges,
  records and sections show 5 to a page, and issued statements too, inside
  the account statement. The same lists' own pages don't change.

**Order,** one PR at a time, each merged at the owner's word:

| PR | What | Database | Status |
|---|---|---|---|
| 1 | Deleting an employee for good, Super Admin only | None | Done, #586 (23 December) |
| 2 | A client's page, 5 to a page | None | Done, #587 (23 December) |
| 3 | Delete before approval, and its permission | None | Done, #588 (23 December) |
| 4 | The audit log's base: company, before and after, its filter | New empty columns, with the owner's own yes | Done, #594 (23 December) |
| 5 | Lines for money, contracts and requests | None | Done, #595 (23 December) |
| 6 | Lines for the rest, and the test | None | Done, #596 (23 December) |
| 7 | The rollback button, with approving and rejecting an expense and approving a client expense | None | Done, #597 (23 December) |
| 8 | Rollback where an undo exists today: collection, statements, reviews, salary adjustments, punches | None | Done, #598 (26 December) |
| 9 | Rollback by a reversing movement: paying an expense, custody, cash accounts | None | Done, #599 (26 December) |
| 10 | Rollback of leave, advances, debts, task transfers, and salary and settings edits | None | Done, #600 (26 December) |

**PR 4, as built:**

- **The database:** five empty columns on the audit log and two indexes, the
  only change the whole plan needs: the company an entry is about, the values
  before and after, what it's linked to, and the entry a rollback undid. No
  entry there changes. It runs on production as the PR is merged.
- **The company** is on every entry: named by the act, or found by what it's
  on, then by who did it (`lib/services/audit-company.ts`). So the filter
  finds a Super Admin's acts and the system's with the company they were on.
  Entries from before it are still found by who did them, until they're
  pruned. A test stops an entry written without one.
- **The page** says each entry's company while the list is every company's.
- **Before and after:** `changesOf` keeps only the fields that changed, and
  the page reads each as "before → after". Changing an expense is the first
  act that uses it; the rest come with PRs 5 and 6.
- **90 days:** nothing prunes an entry sooner, whatever number it's asked for.
- **Whether an act can be rolled back** isn't kept on its entry: it's worked
  out from the act and how its item stands, as PR 7 shows the button.

**PR 5, as built.** Each of these writes one entry, in the act's own
transaction, so neither is kept without the other:

- **Contracts:** ending one, with its last working day, the settlement, what
  it pays and the debts it left; reinstating someone; and a status the system
  changed on its date, as the system's.
- **Cash accounts:** one opened, an amount added, an adjustment and a transfer
  reversed, each with the balance before and after.
- **Task requests:** sent, approved, rejected and closed. A decision keeps
  what the reviewer changed in the request too.
- **More time on a task or an obligation:** asked for, withdrawn and rejected.
  An approval is the extension's own entry, as before, with the request's id.
- **A name change asked for,** as its decision already was.

And these keep what they left out:

- A client expense changed: every field before and after.
- A cost, file, note or location deleted from a task: what it was, whose, and
  the amount. It wrote a second entry with no task on it, which is gone.
- A task's payment status changed: the one before. Marking several paid says
  which ones it paid.
- A bonus or deduction added: the adjustment itself.
- Leave approved or changed where it's taken out of salary (§7.68): the days
  each month takes, and the deductions.
- A month's suspended days decided (§7.71): how they stood before.

No permission and no migration.

**PR 6, as built.** The acts that still had no entry:

- **Obligations:** one created, by a person or as the next of a repeating one,
  which is the system's; and a comment added or deleted, with what it said.
- **Payslips sent,** one entry each time they're sent, with who sent them and
  which went; and a final settlement sent again.
- **An account's own sign-in:** a password changed from the profile, or set
  for someone else there; two-factor turned on or off; a device trusted, and
  trusted devices removed. The client portal's too, under its client.
- **An import template uploaded,** and a Super Admin's details changed.

And these keep what they left out:

- A task, an obligation or a record deleted: what it said, its dates and its
  people, and a task's costs. A section deleted: the records that went with it.
- An employee deleted: their name, email and username.
- A client or a record changed, and a record renewed: the values before.
- Every point of a company reset: whose they were.
- Tasks imported: which ones they are.

**One act, one entry.** Ten routes wrote a second one beside their service's,
most with no item on it: paying, reviewing, transferring, penalising, importing
and deleting tasks, taking a location off one, deleting a request, and asking
for leave. Those are gone.

**The test** (`lib/audit-coverage.test.ts`) reads the code and fails where a
function changes what Nizmo keeps with no entry, its own or that of all it
runs in, and where a route adds a second. What needs none is listed there, each
with why: a punch, which is its own record, what a terminal or a phone says of
itself, one's own language, a reminder marked as sent, and Nizmo's working
tables. It can't tell where a function writes an entry for one thing it does
and none for another, so that stays with its review.

No permission and no migration.

**PR 7, as built.** The Audit log's entries for approving or rejecting an
expense, and for approving a client expense, have a Roll back button.

- **The button** is off, with why beside it, where the item has moved on: paid
  back, added to a payslip, in a final settlement, on a statement issued to
  the client, deleted, or decided again since. One rolled back says when and
  by whom.
- **The dialog** says what the act was on and what will happen, then asks for
  a reason, up to 300 characters, and an authenticator code. A code entered
  earlier doesn't do, and nothing is sent until the button is pressed. Its
  wrong tries count with the high-risk confirmation's, five in fifteen
  minutes.
- **What happens:** the expense goes back to waiting for approval, with
  nothing left of the decision. Whose it is is told and, for a rejection,
  whoever added it. A client expense goes back with its amounts as they are,
  corrected or not. Where a company pays expenses back by itself as they're
  approved, the approval is closed as paid until PR 9 undoes payments.
- **The server** reads the item again under the locks that payroll,
  settlements and statements take, and refuses one that isn't as the dialog
  showed it. The rollback's own entry keeps the reason and is linked to the
  one it undid, which can't be undone twice.
- **Entries from before this** have it too, for as long as they're kept.

No permission and no migration.

**PR 8, as built.** The same button and dialog on the acts that already had a
way to undo them, each undone as its own page does it:

| Act | What rolling it back does | Closed once |
|---|---|---|
| Charges marked collected | All of them due again, together | One was marked uncollected, or collected again for this client or another |
| A client expense collected | Due again, still on its statement | It was marked uncollected |
| A statement issued | Deleted, its expenses free for another | It's approved, a later one is issued, or something on it is collected |
| A statement approved | Waiting for approval again, and off the portal | It was unapproved |
| A task or an obligation reviewed | Pending confirmation again, as it was handed in | A task's costs are paid, it's rated, its nested tasks are finished, it was given to someone who never handed it in, or it moved on |
| A task or an obligation rated | Awaiting its rating again, its points taken back | It moved on |
| A bonus or a deduction added by hand | Taken off its month | The month's payroll is approved, or a final settlement counted it |
| A punch added by hand, or a file of them | Withdrawn, and attendance worked out again | A month they're in is paid, or a settlement counted their day |

- **A review isn't a return.** Returning work sends it back to its people to
  be done again; rolling its review back leaves it handed in, for another
  review. An obligation sent back before its deadline is in progress again,
  with no decision left on it, so its entry has no button. Neither has a
  review of work that wasn't waiting for one, nor a change to an obligation
  that did more than decide it.
- **What doesn't come back:** a statement's email already sent, and custody
  held for a task that moved to someone's balance as it was approved. The
  dialog says so.
- **Who's told:** a reviewed or rated work's people, and whoever's bonus or
  deduction it was.
- **An obligation's history** says its review was rolled back, and when.
- **A file of punches** is asked whether its months are paid as the dialog
  opens, not in the list, as a file can hold thousands.
- **Each kind of act** has its own rules in `lib/services/rollback-*.ts`; who
  may, the reason, the code and the locks stay the same for all. The pages'
  own ways to undo stay as they are, with their permissions.

No permission and no migration.

**PR 9, as built.** Money goes back by a movement the other way, dated today,
with the reason as its note. No movement is changed or deleted, except that a
task cost's payment is its own record and goes with it.

| Act | What rolling it back does | Closed once |
|---|---|---|
| An expense paid in cash or from custody, by someone or by itself | Approved and due again, with what custody paid put back on its balance | It was paid again, or it was from custody and they've left or custody is turned off |
| A task's cost paid in cash or from custody | Due again, its share and its task unpaid, custody put back | The same, or the task was rated since, whose rating goes first |
| Either added to a payslip | Off the payslip, and due again | The month's payroll is approved |
| Custody given | Taken off them, and back to the cash account or the custody it came from | They no longer hold that much, but for what the company owed them already as it was given (§7.51), it was reversed, or either has left |
| Custody returned | Back on theirs: for the task or the client it was for while that's open, else their running balance | They've left |
| A custody balance corrected | Corrected the other way | They no longer hold that much, or they've left |
| Negative custody settled | Below zero again | They've left |
| Custody moved to the running balance by hand | Held for its task or client again | The task is decided or the client archived, or it was spent |
| A cash account added to, or adjusted | The opposite movement, naming the one it reverses | It was reversed |

- **Cash isn't collected by Nizmo.** What was handed over in cash is for the
  company to collect; the dialog says so.
- **After it,** an expense's approval can be rolled back too, as it's closed as
  paid only while it's paid. Where a company pays by itself, a payment rolled
  back isn't made again by itself: it's paid from Employee costs.
- **Never below zero:** custody is taken back only as far as they still hold
  it, first from what it was given for. Someone already below zero as it was
  added goes back to what they were owed, and no further (§7.51). A cash account may go below zero, as
  it may when it's used.
- **No button** on what a final settlement paid or settled, on custody moved
  because its task was decided or its client archived, on money passed on with
  a transfer, on an account opened or who may use it, or on a task's payment
  status from before costs were paid one by one. None of the custody or
  account acts has one while the company has custody turned off.
- **Who's told:** whoever was paid. Custody's own acts tell nobody, as
  recording them doesn't.

No permission and no migration.

**PR 10, as built.** What's left of the plan. An act before one rolled back
can be rolled back in turn, but for a salary's.

| Act | What rolling it back does | Closed once |
|---|---|---|
| Leave approved | Waits for a decision again, its days back on the balance or the salary, and attendance worked out again | Its month is paid, a final settlement reached it, their balance was renewed for a new year since, or they've left |
| Leave rejected | Waits for a decision again | They've other leave or a mission on its days, or they've left |
| Leave's days re-evaluated | The days it took before | As approved, or their balance doesn't cover the days again |
| A salary advance approved or rejected | Waits for a decision again, as it was asked for | An installment was taken, it was changed since, they've left, or one rejected would be open beside another where the company allows one at a time |
| A salary advance settled early | The installments left are taken by payroll again | Payroll took it, a final settlement did, they've left, or it would be open beside another where the company allows one at a time |
| Its next installment moved | Back in the month it was due in | It was taken |
| A debt written off | Owed again, for what was left, with why it arose | It's no longer written off |
| A task transferred | Back with whoever had it, off whoever it went to, custody passed on with it back too | Whoever it went to has worked on it or handed in, the people on it changed, custody passed on with it from several people or to someone already on it, or isn't all that's held for the task now, or someone it goes back to can't be given tasks now |
| A salary changed | What held before, from the same month, with what was set for later months kept | Its month is paid, it was changed again, or they've left |
| A company's settings changed | All of that change together | Any of them was changed since, or together with what was changed since they'd break a rule saving them asks for |

- **Cash isn't collected by Nizmo:** a salary advance paid out is for the
  company to collect, and what was received to settle one early is for it to
  return. The dialog says so.
- **A transfer's extension stays,** as its new date may have been told to
  others. Custody comes back to be confirmed, as any passed on is; what was
  given for the task since stays with whoever it was given to.
- **A salary's history keeps both.** The change stays, with the rollback
  recorded after it.
- **Writing off a debt** now keeps in the audit log why the debt arose, which
  writing it off replaces.
- **No button** on a profile edit that changed anything besides the salary; on
  settings that move days between months (the time zone, the day payroll
  closes), that change what's there as they're switched (custody, ratings),
  or that guard accounts, nor on a name or a logo; on hours off, missions,
  missing punches and overtime decided; on payroll deductions, whose entry
  keeps only their descriptions; or on a request withdrawn by whoever asked.
- **Who's told:** whoever the leave or the salary advance is for, and
  everyone the task goes back to or leaves. A salary, a debt and settings
  tell nobody, as changing them doesn't.

No permission and no migration.

### 7.67 Coming back to a list as it was left (Done, #589, merged on 23 December)

**Status:** the owner reported it on a call on 23 December and asked for it
the same day, in one PR for every list, before PR 4 of §7.66. Built and
merged in #589.

**What was wrong.** On page 3 of a list, or with a filter on, opening an
item and coming back showed the first page with no filter. Two causes:
many lists kept their page, search and filters only while they were on
screen, and the lists that keep them in the page's address lost them to
the item's own back link, which went to the list as it opens.

**What changes:**

- **Every list keeps its place in the page's address:** its page, search,
  filters and order. Clients, Employees, Companies, All users, Owners, Super
  admins, Records, Locations, the Costs tabs (Client dues, Expenses, Client
  expenses), My costs, custody and its history, cash accounts, the saved
  names, usernames, Who can, and the person picked in Attendance's days and
  punches. The lists on a client's page each name their own, so one's page
  isn't another's. Tasks, Requests, Task requests, Obligations, Employee
  costs and the Audit log did already.
- **A page's back link returns to the list as it was left,** where the page
  was opened from it, and to the list as it opens otherwise. Cancel on a new
  task, a new employee, and a bonus or deduction does the same, and so does
  deleting a task or an obligation.
- **Unchanged:** Client dues still opens on Not collected, a client's page
  still shows 5 to a page, and the side bar's links open a list afresh.
  Another company picked in the top bar still starts from the first page.

No migration and no new permission.

### 7.68 Leave deducted in its own month, and Nizmo's own payslip lines (Done, #590, merged on 23 December)

Asked for by the owner on a call on 23 December: leave taken out of salary was
deducted whole from the month it was approved in, though some of its days were
in the next.

**Decided:** December's days come out of December's salary, and January's out
of January's.

- **Which month a day belongs to:** the payroll month that counts it (§7.10),
  so a day after a payroll's close is the next month's.
- **How the days are shared:** by the leave's work days in each month, every
  day but Friday, as approving counts them. Days typed that aren't the leave's
  work days are shared the same way, in half days: ten work days, seven and
  three, approved as five are 3.5 and 1.5.
- **A month whose payroll is approved** takes nothing more: its days come out
  of the first month after the latest approved.
- **Changing the days afterwards** shares the new number again. What an
  approved month took stays, and the open months take the difference; fewer
  days than it took is refused. A month's part undone by hand stays undone.
- **A final settlement** also takes the days up to the last working day of
  leave that's deducted in a later month, so someone taken back on doesn't
  have them twice (how, since §7.70, is there).
- **The Salary tab** can show a coming month that leave is already deducted
  from. Its record doesn't stop the months before it being filled in.
- **Payslip lines Nizmo names itself** are in the page's language, on the
  Payroll page, the payslip, the Salary tab's list and the settlement: the
  salary and its days, leave, a debt paid back, a lateness penalty, and a
  bonus or deduction with no reason. A reason a person wrote stays as they
  wrote it. Leave says the days that month's part is for, never the request's
  id. Lines saved before read right too.
- No migration, and no new permission.

### 7.69 Whether a suspension's days are deducted, asked as it's lifted (Done, #591, merged on 23 December)

Asked for by the owner on a call on 23 December: payroll counted a
suspension's days as undecided and paid them, and nothing in Nizmo ever asked
for the decision.

**Decided:** whoever makes a suspended account active again is asked whether
the days it was suspended come out of the salary or are paid, and the payslip
follows the answer.

- **Where it's asked:** the profile's form and the Employees list, in one
  dialog. The server asks: both routes that write a status refuse to lift a
  suspension until it's answered (`SUSPENSION_PAY_UNANSWERED`), and neither
  answer is picked for them.
- **Which days:** whole days, as payroll counts them. The day it began and
  the day it's lifted are paid either way. Where there's no whole day, or the
  company's package has no Payroll, nothing is asked.
- **The number of days shown is sent with the answer.** If it has changed, as
  past midnight or once a month is approved, it's asked again.
- **Two people lifting it at once:** the first one's answer is kept, and the
  second is told the account is no longer suspended, with nothing saved.
- **A month whose payroll is approved** keeps what it paid. The dialog says
  how many days that is, and only the days in months still open are deducted.
- **A day that's also leave taken out of salary** comes out once: the
  suspension takes it, and the leave takes the rest, on the payslip and in a
  final settlement.
- **The audit log** keeps the answer and the number of days, with the status.

**Not built, and still as it was:** a suspension lifted before this with no
answer, one still open when its month is approved, and one a contract's end
closes stay undecided, so they're paid. §7.71 decides them on the Payroll
page.

No migration and no new permission: the decision's column was there
(`EmploymentEvent.deductSuspension`).

### 7.70 A contract that ends during leave taken out of salary (Done, #592, merged on 23 December)

Found while building §7.68, and older than it: a contract that ended during
leave taken out of salary still had the rest of the leave deducted, by the
final settlement, or by a later month's payslip for someone taken back on.
Leave from the 20th to the 31st with the 22nd as the last working day took
eleven days, not three.

**Decided:** days after the last working day aren't deducted, in the
settlement or in any month.

- **What a month takes** of leave is only its days while they're employed, as
  the salary pays only those. It's read from the contract as it stands, on the
  payslip and in a final settlement, however the contract ended.
- **The deduction itself stays as it was approved**, so nothing has to be put
  back when someone's taken back on: the leave is deducted again from the day
  they're back, and never for the days between. There's no other way to undo
  an end of contract.
- **What a settlement took of a later month's leave** (§7.68) is left out of
  that month's payslip by its days, in place of moving the deduction to the
  leaving month. Each day always has the same part, so the two add up.
- **A paid payslip** that took the leave whole has the days after the last
  working day given back in the settlement, and a debt its deduction made is
  given back in full.
- **A payslip already approved** keeps saying the days it took.
- **Changing the number of days** of leave a settlement has taken is refused,
  as the settlement's statement has them. No screen offers it for leave taken
  out of salary.
- **The Salary tab** lists the deduction as it was approved.
- No migration, and no new permission.

### 7.71 Suspended days decided on the Payroll page, before a month is approved (Done, #593, merged on 23 December)

Asked for by the owner on a call on 23 December, after §7.69: someone can stay
suspended past the end of a month, and nothing let their days be deducted
without lifting the suspension.

**Decided:**

- The Payroll page decides whether someone's suspended days are deducted or
  paid, and they stay suspended.
- It's a restriction: a month isn't approved while anyone on it has suspended
  days with no decision. The tick that let it through, saying the approver
  knew they were being paid, is gone.
- A decision is for its own month only. Someone still suspended the month
  after needs a new one before that month is approved.

**Built:**

- **Who decides:** whoever may save the month's draft or approve it. No new
  permission. By the permission to approve alone, it asks for the code that
  approving asks for.
- **Which suspensions:** one still on, one lifted with no answer, and one a
  contract's end closed. Where some of a person's days in the month are
  undecided, the decision covers those; once all are decided, Change covers
  all of them.
- **Until when:** while the month is a draft, and once it has begun. An
  approved month never changes.
- **A suspension still on** is counted to the month's end, as the payslip
  counts it. Lifted sooner, only the days it lasted are deducted.
- **Lifting it later** (§7.69) asks only about days not yet decided, and says
  how many were. With all of them decided, it asks nothing.
- **Approving** checks the figures it works out last, too, so someone
  suspended while it's being approved holds it as well.
- **A contract's final settlement** already took the suspended days up to its
  last working day, so the month isn't held by them and nothing decides them.
  Ending a contract reads the days it pays again under the same locks, and
  isn't recorded with days that were decided since End contract showed them.
- **How it's kept:** a row of its own on the employment record, of the type
  that suspends but with an answer, dated in the month it's for. Whatever
  reads who is suspended leaves it out. It took the place of splitting the
  suspension at an approved month, which §7.69 did.
- **The audit log** keeps the answer, the month and the number of days.

No migration: the decision's column was there.

### 7.72 The period performance is over, and Reset points gone (Done, #601 and #603, merged on 26 December)

Asked for by the owner on a call on 24 December. Nobody uses Reset points,
which was for the points before ratings (§7.38), when a company started them
again at the end of a month or a year. Picking the period does that without
losing anything. The mockup, approved the same day:
https://claude.ai/artifact/KPw8Eb6PQbrtgCT9wrDvB4

**Decided:**

- Three screens have the period: Home's top performers, the Employees page,
  which is the leaderboard, and a person's Performance card.
- The choices, in the owner's order: Custom period, Last month, This month,
  Last year, This year, and All time last. Home has all but Custom period.
- Every screen opens on This month. All time says how someone has done since
  they started.
- Fewer than 3 rated in the period: after the ranked, with no place.
- The period picked on one screen goes along to the next.
- The Employees page opens by performance, best first, for whoever may see it.
- Its filters are one tidy bar, the period beside the search.

**In two PRs, each merged on its own word:**

| # | What | Database | Status |
|---|---|---|---|
| 1 | The period on the three screens | None | Done, #601 (26 December) |
| 2 | Reset points removed: its button, both routes, its permission. Old entries in the audit log stay and read as before | One migration takes the permission off the roles that have it, with the owner's own yes | Done, #603 (26 December) |

**Built (PR 1):**

- `lib/appraisal-period.ts` has the periods and turns one into days on the
  company's own calendar. The score is worked out as before, over them.
- **Someone's place** is among everyone at work whose performance the viewer
  sees, as Home's are, so searching or filtering doesn't change it, and the
  viewer's own place is counted though they aren't on the list. Someone
  suspended keeps their score and has no place.
- **A Team Leader's places** are their team's. Where the company shares its
  top three with everyone, Home's are the company's, so the two can differ.
- **Home's card stays** when nobody is ranked in the period, and says so.
  Who has the card hasn't changed.
- **A person's card** asks for itself, `GET /api/users/[id]/appraisal`, so
  picking another period loads the card alone.
- **With the appraisal off,** the Employees page keeps its Points column and
  has no period.

**Built (PR 2):**

- **Gone:** Reset points in the Employees list's row menu, its route and its
  dialog, and the Super Admin's route for a whole company, which no screen
  asked.
- **Its permission** (`requests.reset_points`, code 14) is retired as §7.59's
  were: its migration takes it off every role and template, whose holders
  reload what they may do once.
- **Kept:** everyone's points and ratings, and the audit log's entries for past
  resets, still in words.
- **With the appraisal off,** points add up with no way to start them again.

### 7.73 Company reports: a weekly and a monthly one for the owners (Done, #602, #604, #610, #614, #616 and #617 merged on 26 December)

Asked for by the owner on a call on 24 December, and decided part by part the
same day. An owner reads what matters in a minute, without going through the
pages. The mockup and the plan in Arabic, approved the same day:
https://claude.ai/artifact/Wz2qBDH9CavKwQZPo5LvEX

**Decided:**

- **Who gets it:** every owner of the company (`OwnerPeriod`), and its Admins
  only while no owner is marked. No new permission: each line still follows
  what its reader may see.
- **When:** the weekly one on the first work day after the days off, by the
  company's attendance policy, or Sunday to Thursday without one. The monthly
  one on the month's first work day. Both at 05:00 UTC. A public holiday
  moves them to the next work day. The weekly one still covers the seven days
  before its week started, so a holiday leaves no day out.
- **The weekly one:** what waits for the owner's own decision (reviews,
  approvals, requests, expenses, fees, face photos, ratings), what's overdue,
  client records expired or expiring within 30 days, and last week's top
  three, from 2 rated works. Numbers with no names but the top three's, each
  linking to its page already filtered. Not in it: approving the month's
  payroll, approved task requests, client statements, attendance differences.
- **The monthly one:** what was finished, how much of it on time, the expenses
  approved, records that expired and weren't renewed, and the month's top
  three, from 3 rated works, beside the month before; what waits now is one
  line.
- **Where:** an email with the numbers alone, and one button on Home, Company
  reports («تقارير الشركة»), which opens them in a large dialog, Week and
  Month, with a small line under each number, such as how long the oldest has
  waited. Home gets no card. A red dot on the button says a report is new,
  until that owner opens it.
- **On a phone:** a notification with the numbers only, once for each report,
  or one for both on the same day. It's sent by the web notifications planned
  for all of Nizmo, a plan of its own.
- **Off:** a switch for the company, off to start, and one for a person's
  email.
- **Not to be done:** an end date on an employee's contract for this, and
  sending a report to an address outside Nizmo.

**In six PRs, each merged on its own word:**

| # | What | Database | Status |
|---|---|---|---|
| 1 | An Overdue filter on Tasks and on Obligations | None | Done, #602 (26 December) |
| 2 | The base: which day a report goes out, who gets it, what was sent and opened, the two switches | One migration, a table and two columns, with the owner's own yes | Done, #604 (26 December) |
| 3 | The week's numbers, the button and its dialog, the company's switch. After §7.72's PR 1, whose period it uses | None | Done, #610 (26 December) |
| 4 | The week's email in both languages, a person's switch, the daily job and its line in System Health, the red dot | None | Done, #614 (26 December) |
| 5 | The monthly report, and a filter for what was finished in a month | None | Done, #616 (26 December) |
| 6 | The report's notification, after the web notifications' own base (§7.76) | None | Done, #617 (26 December) |

**Built (PR 1):**

- **Overdue** («متأخرة») is a choice in the status filter of both lists, in
  the address as `?status=OVERDUE`, and in both lists' APIs. It isn't a status
  of its own.
- **What it is:** past the date that counts, the extension once there is one
  (§7.34), and Pending or In progress. `isOverdue` and `overdueWork` in
  `lib/deadline-extension.ts` say it once, for a row and for a query.
- **The Obligations list** marked one handed in after its deadline passed as
  overdue, while the obligation's own page and the Tasks list don't. It now
  says the same as they do, so the red rows are the ones the filter finds.

**Built (PR 2):** nothing on any screen yet, and no job runs.

- **The day** (`lib/company-reports.ts`): the first work day after the longest
  run of days off, and where two runs are as long, the one after Friday's;
  Saturday for a company working every day. Each day follows the work week in
  force on it. The work day after is a second chance, once, as the same report.
  A week that's all holidays has no weekly report; the monthly one waits.
- **Who** (`CompanyReportService.readers`): the owners now who can sign in, or
  the company's Admins where there's none, less anyone only acting as one. No
  one while the company's switch is off.
- **A copy for each person** (`CompanyReportCopy`): once for each report,
  however many runs. It's taken before its email is sent, so two runs send
  one; a refused email can be tried again, and one whose end isn't known
  isn't. When it's opened clears that person's red dot for its kind. It never
  holds what the report said, and the nightly clean-up deletes it after 90
  days.
- **The switches:** `Company.companyReportsOn`, off to start, and
  `User.companyReportEmails`, on, which stops the email alone.
- **The migration** (`20270412000000_company_reports`) only adds. It runs on
  production with the merge, so it waits for the owner's own yes.

**Built (PR 3):** the week's report, on the screen alone; no email yet.

- **The button** («تقارير الشركة») is the last of Home's header, only for
  whoever `readers` names, and where the package leaves the report something to
  say. It opens a large dialog. That it's open is in the address
  (`?report=week`), so Back from a list finds it open.
- **What it says** (`weekReport`, `GET /api/company-reports/week`, which asks
  again who's reading): every number is as it is now, and the top three are
  last week's. The numbers are Home's own (§7.74), by the same queries, but
  task requests, which are those to review alone.
- **Under a number:** how long the oldest has waited, what expenses add up to,
  the two kinds of request there are most of, and the nearest three records to
  expire. How long isn't said where one of them has no date. Days are the
  company's own.
- **Overdue work names nobody:** how many, how late the oldest is, and how many
  people it's with.
- **Client records** are Home's two numbers, by one count: active clients'
  records expiring within 30 days, and those expired. Each opens the Records
  filter Home's opens, which finds the same ones. Home counted each record from
  its own reminder day until now, and one with no reminder on its last day alone
  (§7.45); the owner chose 30 days in both on 26 December. The reminders
  themselves still go out on each record's own days.
- **The Records page's filter** has four choices (the owner, 26 December), all
  records without one: Expiring soon, within 30 days; Expired; Reminder due,
  within a record's own reminder days; and Archived clients, theirs whether
  expired or not. The first three are active clients' alone. An older link still
  opens its list. A client's own page keeps its two, archived or not.
- **The top three** need 2 rated works in the week, an owner not among them. The
  part isn't there with nobody rated enough, or the company's appraisal off.
- **The company's switch** is a card on its settings' General tab, kept in the
  audit log, where the Super Admin can roll it back (§7.66). It's off until
  someone who may change that tab turns it on.

**Built (PR 4):** the week's report goes out by itself.

- **The job** (`/api/cron/company-reports`, daily at 05:00 UTC, in System
  health as Company reports; `company-report-send.service.ts`): for each
  company with the reports on, on the day one is due, it puts out each reader's
  copy and emails it. Not for a company that's banned or out of its
  subscription, nor while Nizmo is under maintenance, nor from a preview. A
  trial and the days of grace count as in.
- **The email** (`lib/company-report-email.ts`), in the language its reader's
  account keeps: how many of each, each a link to its list, and last week's top
  three. No amounts, no client's or record's name, and nobody late is named.
  Its numbers are the dialog's, so client records are Home's too. What the
  reader's role shows on Home (§7.74) doesn't change it.
  With nothing to do it says so in a line, so it's known to be working. It's
  worked out from the reader's own role, as their session would be.
- **Only to a verified address.** Without one, or with the email off, the
  report is still behind the button, with its dot.
- **An email that didn't go:** one the mail server refused, or never got, is
  sent on the second chance. One that may have been delivered isn't sent
  again. Either way the others go, and System health says the job failed.
- **One's own switch** is a card on their profile, there only for whoever the
  reports go to. It stops the email alone, and writes no audit entry, as
  one's own language doesn't.
- **The red dot** on Home's button is there from when the report goes out
  until that person opens it, on every device of theirs. An owner's doesn't
  change another's.
- **Before it's turned on for both companies:** one company for a week first.

**Built (PR 5):** the month's report, beside the week's everywhere it is.

- **What it has** (`company-report-month.service.ts`): tasks and obligations
  completed last month; how much of that was handed in by the date that counts;
  what was due that month and still isn't done; staff and client expenses
  approved, how many and how much; active clients' records whose date fell in
  the month and is still that one; the top three, from 3 rated works; and how
  many items wait for a decision now. The dialog has the month before's under
  each.
- **The day work was completed** is when it was approved without a rating, else
  its rating's (`lib/completed-work.ts`), the same as performance uses. Work
  completed before either was kept has no day, so no month counts it.
- **No comparison** where the month before has none completed and no expense
  approved, as a company's first month.
- **On time** is out of what has a hand-in's time, and the small line says how
  many that is.
- **A filter by when**, for its links to open what they counted: Completed on
  Tasks and Obligations, Approved on the Expenses and Client expenses tabs.
  Overdue work and expired records open their lists' own filters, which have
  those of other months too.
- **Its email** goes out with the job on the month's first work day. Where a
  week's is due the same day, each is an email of its own.
- **Opened** is kept for each kind, so opening the week's leaves the month's dot.

**Built (PR 6):** the report's notification, on §7.76's (#607, #609, #611).

- **A line in the bell** (`lib/company-report-notice.ts`), which is how
  everything reaches a device: "The week's report is ready. Waiting for your
  decision: 22. Overdue: 9." It opens the report, and opening the report first
  marks it read, so no device says it after.
- **On a device** it's a kind of its own, Company reports, which its reader can
  turn off in Notification settings; only they see it there. It waits for their
  quiet hours, so with 10 PM to 8 AM it comes at 8.
- **The lock screen** has the report as its title, and the two numbers below,
  with nothing else of the notice.
- **Once:** it's written with the report's copy, not with its email, so an
  email tried again brings no second one. A week's and a month's on the same
  day are one, which opens the week's.
- **With the copies or not at all:** the two are saved together, so one that
  couldn't be written leaves the report for the next run, and two runs at once
  never make two of a week's and a month's.
- **None for a week with nothing that needs them.** The email says so. The
  month's always has one.

### 7.74 Home in one order, picked for each role from its permissions (Done, #605, #608, #613 and #615 merged on 26 December)

Asked for by the owner on a call on 24 December: something about Home felt
off. What waits for a decision and what's late were at the bottom or not on
it, under big cards that aren't urgent. The review, the plan and the mockup in
Arabic, approved the same day: https://claude.ai/artifact/MHtnTwZkD9TKmrQu6omEDL

**Decided:**

- **One order for every role,** what a role doesn't have closing up: one's own
  punch today, Needs your decision, overdue work, one's own work this week,
  client records and attendance today, top performers beside the tasks' donut,
  leave and ratings, and the month's bonuses and deductions.
- **Added:** expenses waiting for approval, overdue obligations, one line of
  attendance today, and one's own punch today, for everyone but an owner.
- **The two record expiry numbers** are one small card.
- **Gone:** the all-time task completion number. The donut says it.
- **The donut keeps its exact look.** Only its size may shrink a little.
- **A Dashboard group in a role's permissions:** each section on or off, at the
  company's, the team's or one's own reach, for any new role too. A section
  never shows more than the role's own permissions let that person see.
- **The built-in Admin role stays locked** but for that group.
- **Client records start hidden** on an Employee's Home, which changes §7.45's
  decision of 11 December. The Records page is as it was.

**In four PRs, each merged on its own word:**

| # | What | Database | Status |
|---|---|---|---|
| 1 | The overview for whoever manages others: the order, Needs your decision with expenses and every request, overdue obligations, the small records card, the compact donut | None | Done, #605 (26 December) |
| 2 | One's own work: what's overdue and due this week, for employees and Team Leaders; the Super Admin's Home | None | Done, #608 (26 December) |
| 3 | One's own punch today, and attendance today | None | Done, #613 (26 December) |
| 4 | The Dashboard group in a role's permissions, which Home reads in place of the role | Rows for the roles there are, with the owner's own yes | Done, #615 (26 December) |

**Built (PR 1):**

- **What waits** is counted in one place, `waitingForDecision` in
  `lib/services/decisions.service.ts`, for Home and for the company reports
  (§7.73). Each queue is there only for whoever decides it: task reviews no
  longer show to whoever sees tasks without reviewing them, and don't count a
  company-wide reviewer's own. Employee requests are every kind, where only
  leave and name changes were counted: what Requests counts in the side bar,
  less what someone sees there and can't decide.
- **It's on one's own Home too,** so someone who only decides requests, or
  expenses, sees what waits.
- **What's overdue** is `overdueFor` in `lib/services/overdue.service.ts`: the
  same rule and reach as each list's Overdue filter (§7.73's PR 1), so a number
  is how many its list opens on. For a Team Leader, obligations are their
  team's tab.
- **Home greets by name** for everyone but the Super Admin.

**Built (PR 2):**

- **One page for everyone.** The overview and one's own dashboard were two
  layouts; now each part asks whether it's about others or oneself, which is
  what PR 4 hands to the role.
- **My work this week** (`lib/services/my-week.service.ts`) is one's tasks and
  obligations together, by the company's calendar and not the server's. Before,
  a task was there from today on only, so one past its date showed nowhere, and
  obligations were the five nearest with nothing marking the overdue. What's
  overdue says the company's day too.
- **Whoever manages others** has their own overdue at the start of it, as a
  Team Leader's own obligations aren't in their team's list.
- **Two links, not one View all,** as tasks and obligations are two lists.
- **Leave** is there for whoever holds Request leave, so not an Admin's.
- **Their own bonuses and deductions** are titled as theirs, so a Team Leader
  doesn't read them as the team's.
- **The Super Admin's Home** follows the company picked in the top bar, where
  only the records card did; with none picked it has no records.

**Built (PR 3):**

- **Before the permissions, not after,** so every section is there when the
  Dashboard group is made, and production's roles change once.
- **Today is read by the engine,** `liveDays` in
  `lib/services/attendance-engine.service.ts`: the engine keeps a day the night
  after it, so Home asks it for yesterday and today without keeping them. The
  schedule, leave, missions, permission hours and owners count as they will in
  the kept day. `attendanceToday` in `lib/services/attendance-today.service.ts`
  reads it once for one's own punch and for how many came.
- **A night shift** stays the day that's going on until a while after its end.
- **A terminal's punches** reach Nizmo some minutes after they're made, so one's
  own may take that long to show. A task's or the phone's show at once.

**Built (PR 4):**

- **Eleven permissions, `dashboard.*`,** one for each section, first in a
  role's permissions: today's punch, needs your decision, overdue work, my work
  this week, client records, attendance today, top performers, task status, day
  off credit, ratings, and bonuses and deductions. The scope is the one it
  counts at.
- **They open nothing.** Home counts as if the person held everything no wider
  than the scope picked (`seenAt` in `lib/permissions/home.ts`), so a section
  shows the narrower of the two: picked for the company by a role that sees a
  team's, it's the team's; that sees no one's, it's one's own, or not there.
- **No role's name decides** what Home has any more. A role with none sees a
  greeting and its buttons, and the role editor says so before saving.
- **In the role editor,** a scope the role doesn't see as far as is greyed, with
  what it needs and a button that adds it. Top performers for the company is
  never greyed, as a company may show them to everyone. A new role starts with
  the sections about oneself.
- **Top performers for a team** are the team's even where the company shows its
  three to everyone; a role wanting those has the section for the company.
- **The locked Admin role** changes only here; the server refuses a save that
  changes any other of its permissions with it.
- **Tasks and Obligations** narrow to one's own or the team's for someone who
  sees the company's, where a number on Home that counted those opens them.
  Requests and Costs don't, so for a role that decides for the company with
  Needs your decision picked for the team, those two lists open on more than
  the number.
- **What the roles there are get** (the migration, once, by base role): what the
  mockup had. An Admin: everything but day off credit and ratings, for the
  company. A Team Leader: their team's, their own pay, and client records;
  decisions as far as the role decides. An Employee: their own, and the
  company's top performers where they're shown. Attendance today goes to who
  sees others' attendance, and pay for others to who sees their salaries. Where
  a Team Leader's role doesn't see its team's performance, it has the company's
  top performers, or one it sees today would go.

### 7.75 Nizmo's icon on a phone's home screen (Done, #606, merged on 26 December)

Asked for by the owner on a call on 24 December: adding the site to a phone's
home screen gave a wrong icon, on iPhone and on Android. The site had only a
favicon of 16 and 32 pixels and an SVG, neither of which a home screen takes.

**Built:**

- **iPhone:** `app/apple-icon.png`, full bleed and with nothing see-through,
  and the name Nizmo under it whichever page it's added from.
- **Android:** `app/manifest.ts`, with the icon at 192 and 512 pixels, as it
  is and in the version a launcher cuts to its own shape.
- **The same icon as the check-in app's**, all drawn from `app/icon.svg` by
  the app's own `npm run assets`.
- **It opens full screen**, like an app, at the page each person is sent to
  when they sign in. Device notifications on iPhone need this as well, so they
  use this one manifest.

An icon already on a phone stays as it was until it's removed and added again.
No migration.

### 7.76 Notifications on people's devices (Done, #607, #609, #611, #612 and #629 merged on 26 December, and #632, which takes #629 back, on 27 December)

Asked for by the owner on a call on 24 December: what the bell says should
also reach a phone or a computer with the site closed, through the browser's
own notifications. The check-in app already gets pushes about a person's own
attendance; this uses the same outbox for the rest, on any browser.

**Decided, on the call of 24 December:**

| Point | The owner's answer |
|---|---|
| What reaches a device | What asks something of the person, or answers what they asked for, grouped. The rest stays in the bell |
| Quiet hours | 10 PM to 8 AM in the company's time zone. Each person can change or turn off their own. What gathers goes at 8 |
| The lock screen | No names, amounts or titles |
| Clients in the portal | In the same run of work, with no wait for a trial by staff. No client has an account yet, so a trial with a real client waits for the first one |

**How it works:**

- **Kinds a person can turn off:** assigned work, waiting for a decision,
  answers to requests, attendance, company reports (owners), and running the
  system. A client's people turn a device on or off instead.
- **Grouping:** the first of a kind goes within about five minutes, on the
  job that already runs. The ones after it in the same hour go as one.
- **Not held for quiet hours:** the reminder to check in, and a client
  account's security.
- **Never twice:** a notice has one way out. One about a person's own
  attendance goes to the check-in app where their phone is registered there,
  and to their browsers otherwise. Read in the bell first, it isn't sent.
- **Never late:** half an hour after it was due, it stays in the bell alone.
- **A device stops** on signing out, when its session is ended, for a
  suspended or deleted account, a locked company or maintenance, when its
  browser gives it up, and after 30 days without opening Nizmo.
- **A company's switch**, off to start, covers its people and its clients.
- **Sent only to** the push services of Google, Apple, Microsoft and Mozilla,
  encrypted for that browser. Needs two keys in Vercel's settings; without
  them nothing is sent.
- **iPhone** allows it only for a site on the home screen (§7.75), with the
  one manifest.
- **The company reports** (§7.73) send theirs through this, as a kind of its
  own.

| PR | What | Database | Status |
|---|---|---|---|
| 1 | The base: the tables and the switch, which notices reach a device, what the lock screen says, and when each goes. Nothing seen | One change, additions only, with its own yes | Done, #607 (26 December) |
| 2 | Sending to staff's and clients' browsers from the existing job, and its place on System Health | None | Done, #609 (26 December) |
| 3 | Turning it on from the bell, the settings page, the company's switch, and the privacy page | None | Done, #611 (26 December) |
| 4 | The same for clients, in the portal | None | Done, #612 (26 December) |
| 5 | The news itself as the title, in place of Nizmo's name | None | Done, #629 (26 December), taken back by #632 |
| 6 | The person's company's name as the title, with the news whole below | None | Done, #632 (27 December) |

**Built, PR 1:**

- `lib/device-notice.ts` decides for every notice in the translations: a kind
  and a lock screen text, the bell alone, or not a notice. A new one doesn't
  compile until it's decided. So the rollback notices (§7.66) are decided
  too: a decision or a payment that was undone reaches whoever it was for,
  and a rating, a review or pay stays in the bell.
- `lib/device-timing.ts` says which of a person's notices go now, and which
  go together.
- `NoticeDevice` is a browser somebody turned it on in, `NoticeChoice` what a
  person chose, and `Company.deviceNoticesOn` the switch.

**Built, PR 2:**

- `lib/services/device-notice.service.ts` runs after the check-in app's pushes,
  in the same job, with the same two marks on a notice. A notice nothing took
  keeps them empty and stays in the bell.
- `lib/push/web.ts` encrypts and signs each message with Node's own crypto,
  as the two phone services are reached, so no new dependency.
- **The keys:** `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` in Vercel, one pair
  made once (`npx web-push generate-vapid-keys`). Changing them later stops
  every device until it's turned on again.
- **System health** says whether the keys are there, how many devices there
  are, and how many notifications went in a day. A run where nothing got
  through is an error in the audit log.

**Built, PR 3** (needs the manifest of §7.75, #606):

- **The bell** offers to turn them on for the device in hand, once: Not now
  puts it away in that browser. An iPhone is told to add Nizmo to its home
  screen first. A notification about several things opens the bell.
- **Notification settings,** in the account menu: this device, with one to
  try; the kinds, only those the person can get; quiet hours; other devices.
- **The company's switch** is on Company Settings, General: its own Admin's
  to turn on, and off to begin with. Until then nobody is offered anything.
- **Signing out** stops the browser signed out of, and no other.
- `public/sw.js` shows them. It answers no page's requests, so the site loads
  as it did, and it never moves a tab somebody has open.
- The privacy page names the browsers' own services that carry them.

**Built, PR 4:**

- **The portal's bell** makes the same offer to a client's people, and their
  Notification settings gain this device, above the emails. On or off alone:
  no kinds, and the quiet hours are everybody's to start.
- Their notifications come under the company's name, as its emails do.
- The company's one switch covers them. A preview of the portal offers
  nothing, as the device in hand isn't the client's.
- No client has an account yet, so this is untried with a real one.

**Built, PR 5** (asked for by the owner on 26 December, once the test one had
reached an iPhone and a laptop):

- An iPhone writes "from Nizmo" under every title, and a site can't take that
  away, so a title that said Nizmo said it twice. For staff and Super Admins
  the title is now the news: its first sentence, with any second one below.
- A client's keep their company's name as the title, with the news below.
- A phone or a Mac shows one line of a title, about 40 characters, so the
  texts that were longer are shorter or in two sentences. A test holds them to
  it.

**Built, PR 6** (asked for by the owner on 27 December, once they had tried PR 5
on their iPhone):

- A title's one line cut the news short there. So the news is whole below the
  title again, as before PR 5.
- The title is the person's company's name, in their language, or in the one it
  has. A Super Admin has no company, so theirs is Nizmo. An iPhone's own "from
  Nizmo" stays under it.
- The texts PR 5 had shortened are back as they were, and nothing holds them to
  a title's length.
- A company report's notice (§7.73) reads the same way: its report and its two
  numbers, all below the company's name.
- A client's are as they were, under their company's name.

### 7.77 Attachments: who opens them, a window of their own, and smaller files (Decided, confirmed on 24 December, under way)

Asked for by the owner on a call on 24 December: attachments should take less
space with their quality kept, on the web and on phones. While reviewing one,
they noticed that it opens at the storage's own address.

**Found:**

- Pages open a file at the storage's address, not through Nizmo's own checks.
  Only the client's area opens its files through Nizmo.
- Nine places upload, all through `/api/upload`, and nothing is made smaller.
- A task or an obligation doesn't check that an attachment was uploaded here.
- A task keeps an upload's made-up name, never the file's own.

**Decided:**

- The direct address is closed first. Then attachments open in a window inside
  Nizmo, photos are made smaller, scanned PDFs too, and the files already
  stored come last.
- Photos: 2400 pixels on the longer side, JPEG at 0.80. The original isn't
  kept.
- On a phone, wherever photos are uploaded, a button takes one with the camera.
- No file extension on screen: a file shows its type under its name, such as
  Photo, PDF or PowerPoint file.

**The PRs, in order:**

1. **Who opens a file (#618).** Every file opens from Nizmo's own address, which
   checks who's asking each time by the rule of what carries it: the task, the
   obligation, the record, the cost, the expense, the statement or the cash
   advance. A file nothing carries opens for nobody. A logo and a person's
   photo open for their company's people, and the client's area has its own
   address for its company's logo. What rows hold stays as it is, so nothing is
   moved and there's no migration. A task and an obligation take only a file
   uploaded here for their company's work; one they already have stays. A PDF
   is sent without the sandbox header, in the client's area too, since Chrome's
   viewer refuses a PDF that has it.
2. **The window (#619)**, and a file's type in place of its extension
   (`DESIGN.md` §5.5, A file's window). A task keeps an upload's own name; one
   from before has a number by its place. Files Nizmo sends may be framed by
   its own pages alone, for the browser's PDF viewer. No migration.
   In the check-in app a photo opens in the window as anywhere else, but its web
   view neither shows a PDF nor downloads a file: that's PR 6.
3. **Photos made smaller (#620)** as they're picked, in every place that
   uploads, and the camera button (`lib/smaller-file.ts`). A photo goes as it
   is where that saves less than a tenth, it's under 300 KB, it's see-through
   or moving, or the browser can't read it; one still over 4 MB is refused in
   words that say so. A person's own photo is made 800 pixels. Measured on seven phone photos of 1.9 to 4.3 MB: 387 to 865 KB
   each, in under half a second. The check-in app needs a new build for the
   button on Android; until then it opens the phone's files. No migration.
4. **Scanned PDFs made smaller (#621)**, in the same places and the same way
   (`lib/smaller-pdf.ts`, with `pdf-lib`, loaded once a PDF is picked). Only
   the photos its pages are made of change: 2000 pixels on the longer side of
   an A4 page, more for a larger page, JPEG at 0.75. A signed or locked PDF, a
   printer's colours, a grey with a colour profile of its own, and one that
   would save less than a tenth go as they are. The rest keep the colours the
   file gives them, and the result is opened and its pages compared before it's
   sent.
   Measured on made-up scans: 0.5 to 3 MB came to 190 to 650 KB. What it saves
   on real ones isn't measured. No migration.
5. **The files already stored (#622)**, on System health for the Super Admin.
   A trial opens the photos and PDFs over 300 KB in the browser, the largest
   first, and says what making them smaller would save; it changes nothing and
   can be stopped at any file. Then, for a word typed and an authenticator
   code, those it found are replaced at the same address, so no row changes.
   One that has changed since, or that isn't its kind or smaller, is refused.
   Each has an audit log entry, and its original stays only in the backups.
   Logos, people's photos and templates are left alone. No migration.

6. **PDFs and downloads in the check-in app (#631)**, on the owner's word (27
   December). The page fetches the file from Nizmo's own address with the
   person's session, and hands it to a small plugin of the app's own
   (`NizmoFiles`, `mobile/README.md`), so no package is added. A PDF opens in the
   phone's PDF app on Android and in iOS's own viewer on iPhone; a download
   opens the phone's own screen to pick where to save it, which needs no
   permission. Until then a file is in the app's private cache. It covers every
   file Nizmo sends, the exports too, but not printing a statement. Android's
   own way to draw a PDF inside an app was left out, as it may not show what's
   typed in a form's fields. A pull request that changes `mobile/`
   now builds both apps, to see that they compile. The app needs a new build;
   one from before it works as it did. No migration.

7. **Why PDFs stay as they are (#634)**, on the owner's word (27 December). Their
   trial of the files already stored found that most PDFs over 300 KB wouldn't
   become smaller, and it doesn't say why. A second button on the same card
   looks at up to 100 of them, evenly from the largest to the smallest, in the
   browser, and gives the files and their size for each reason
   (`lib/pdf-stays.ts`): signed or locked, mostly text, photos small already,
   not understood, too slow, or the kind of photo that's left alone, such as a
   scan packed twice, a grey with a profile of its own, or black and white. A
   PDF counts once, under what most of it is. It changes no file, and what's
   made smaller, and how, stays as it was. What to do for each reason is decided
   once the numbers are known. No migration.

**Outside the code:** once PR 1 was live, the bucket was made private, on the
owner's own yes (26 December). Both apps were built after PR 5, with
the camera's button (27 December). Running PR 5's tool on the stored files waits
for theirs too.

### 7.78 Whoever decides attendance requests hears of them (Done, #633, merged on 27 December)

Found while planning §7.76, and asked for by the owner on a call on 27
December: a day off, an expense or a new phone told whoever decides it, but
permission hours, a mission and a missing punch told nobody, in the bell or on
a device. They waited until somebody opened the Requests page.

- Each now tells whoever may decide it, by the deciding routes' own rule:
  holders of its permission (`attendance.approve_permissions`,
  `attendance.approve_missions`, `attendance.correct`) for the company, and the
  person's team leader holding it for the team. Never the person themselves, nor
  anyone suspended.
- It says who asked, for what and when, and opens the request on the Requests
  page. On a device it's one of the decisions waiting, under the same quiet hours
  and grouping, and names nobody.
- The check-in app doesn't push it, as that's for one's own attendance.
- It's written with the request, so one refused tells nobody. A new phone's
  notice goes through the same function (`lib/services/attendance-deciders.ts`).
- **Overtime isn't in it.** Nobody asks for overtime: a day's extra time waits for
  a decision by itself once it's worked out, and told nobody it did. The owner
  asked for it after this went live (§7.80).

No migration.

### 7.79 The office's tax server (Under way, #623 to #627 built, waiting for Codex)

Clients' claims come into Nizmo by themselves from the Tax Authority's portal,
then the portal's letters, alerts and bell notifications. What was decided is in
`TAX_SERVER_PLAN.md`, and how it's built, in five pull requests, in
`TAX_SERVER_BUILD_PLAN.md`.

- **PR 1, the connection and the tax number (#623):** a client has an optional tax
  number, one client's in a company whatever its zeros and dashes. The Client
  portal tab has a Tax server card: add it, its one-time code, move it to
  another computer, revoke it. One at a time in a company. A new high-risk
  permission, Set up the tax server, for the built-in Admin, opens it only
  where the Super Admin lets the company set its own up. Nothing is sent yet:
  the program and what it sends come in PRs 2 and 3.
- Three migrations, `20270415000000_client_tax_number`,
  `20270416000000_tax_server` and `20270416000001_tax_server_permission`: they
  only add, and wait for the owner's own yes.
- **PR 2, the claims (#624):** the Client portal tab has Where tax claims come from:
  Bookmark, as every company starts, or Office server. With Office server no
  file is uploaded, and with Bookmark nothing the server sends is taken;
  changing it keeps everything. What the server sends for a client is checked
  as a file is and replaces its claims in one go, and a section that isn't
  right keeps the figures already there. A client's first figures arrive
  quietly. A number no client has is on Clients not matched, told once to
  whoever may update tax positions. Last run's problems says, for each client
  not finished, what happened and what to do. A password the portal refuses is
  a red notification and an alert on the client's page, for staff only, until
  the portal accepts it; so is a server not heard from for 3 days.
- Its migrations, `20270417000000_tax_claims_source`,
  `20270417000001_tax_figures_from_server` and
  `20270417000002_tax_server_clients`: they only add, and wait for the owner's
  own yes.
- **PR 3, the program (#625):** `tax-agent/`, Nizmo's own tax agent, a Windows
  service on the office's server. Every day at 7 it reads each client's account
  on the tax portal in Microsoft Edge and sends what it finds. Passwords are
  encrypted on that server and never reach Nizmo; one the portal refuses isn't
  tried again until it's changed. Its setup steps open from the round "i"
  beside Tax server. No migration.
- **PR 4, letters, alerts and bell notifications, for staff (#626):** a client's
  page has From the Tax Authority under its Tax position, one list of the three with
  a filter, where Office server is chosen or something already came. Each line
  is known again by its number, stays when the portal drops it, and never has
  its file. One notification a client a run says how many are new, or which
  claim couldn't be read, to its responsible accountant or else to whoever may
  update tax positions; a client's first list of each kind is quiet. When a
  client's tax number changes, the old number's lines go with it, as they're
  another taxpayer's. Clients see none of it yet: showing and hiding come with
  the portal's tab, in PR 5.
- Its migration, `20270418000000_tax_notices`, only adds, and waits for the
  owner's own yes.
- **PR 5, the client's portal (#627):** a client's people have a tab, From the
  Tax Authority, once something in it is theirs to see, with New on a line for
  3 days and one notification a run. Staff show or hide any line. The
  settings' Notifications tab says, for letters, alerts and bell notifications
  each, whether a new one reaches clients by itself, as every company starts,
  or waits for staff to show it: the company's owner changes it, or its Admins
  while it has none, and the Super Admin always. What came before, and a
  client's first list, stay with staff until shown.
- Its migration, `20270419000000_tax_notices_automatic`, only adds, and waits
  for the owner's own yes.

### 7.80 Whoever decides overtime hears that it waits (#637, built)

Asked for by the owner on a call on 27 December, as §7.78 left it out. Where a
company's policy pays only approved overtime, a day's extra time waits for a
decision, and nobody heard. What nobody decides is rejected when the month's
payroll is approved, so it went unpaid.

- Told by §7.78's rule: holders of `attendance.approve_overtime` for the company,
  and the person's team leader holding it for the team. Never the person
  themselves, nor anyone suspended.
- **When a day starts waiting,** not when somebody asks, as nobody does. That's
  usually the night after, when the days are worked out. It's also when a
  punch is put right later, or a decision is taken back. A day already waiting
  isn't told again.
- **One notice each for all the days found together,** as a whole company's are
  found each night. One day names its person and opens it, picked out. Several
  give their number and open the list. A notice for each would be ten or more a
  night in a company like the owner's.
- **This month's and last month's only,** the ones payroll still has to pay, so
  importing old months doesn't fill the bell.
- Approving a payroll rejects the overtime left in its period, so overtime
  found only then isn't told, unless the approval is refused or the day is
  outside the period.
- On a device it's one of the decisions waiting, in its own words, naming nobody.
  The check-in app doesn't push it.
- A company that doesn't pay overtime, or pays it without approval, gets none.

No migration.

## Not here

- The client portal's later ideas stay in `CLIENT_PORTAL_PLAN.md` §13.

## Change log

- **2026-11-21:** Plan written from items 7 to 10 of the owner's list:
  the company's name and icon, splitting each "manage" permission, names
  in both languages, and a development database. To discuss after
  `FIRST_CHANGES_PLAN.md`.
- **2026-11-22:** The owner's answers: the development database on
  Supabase's free plan, starting empty with made-up data, comes first; the
  company's name and icon move to `THIRD_CHANGES_PLAN.md`; names in both
  languages for all three, by a free way. Recommended, for the owner: each
  "manage" permission split by what it does, three left whole, clients
  and obligations first; and names suggested from a list written into
  Nizmo, what each company saves, then the rules.
- **2026-11-22:** The owner approved both recommendations: each "manage"
  permission split by what it does, and names suggested from a list,
  what each company saves, then the rules. The development database is
  next.
- **2026-11-22:** The development database's first two steps done: "nizmo
  dev" made on the free plan, with the `app-assets` bucket and its legacy
  keys. The owner's names, and "maktab drill" for the owner to delete.
- **2026-11-22:** The development database's third step done: previews
  have "nizmo dev"'s 16 settings, and production keeps its own. The
  owner's sign-in for it is their protected Super Admin, copied from
  production without the two-step code.
- **2026-11-22:** The development database is done: #363's preview
  migrated "nizmo dev", the made-up data went in, and the owner signed in
  on the preview. Production's database got nothing from it. The parts'
  headings say what was decided. Saving the production store's settings
  restarted production's database for about 90 seconds; noted, with
  when to change them.
- **2026-11-22:** Previews and production kept apart: previews have
  their own `NEXTAUTH_SECRET` and are behind Vercel Authentication, and
  the owner's copy in "nizmo dev" has its own ID.
- **2026-11-22:** #363 merged. The rest of the renaming decided: the
  Vercel project and the GitHub repository become "nizmo", and new
  backups are named `nizmo_…`. Previews hold no production secret now.
- **2026-11-22:** #364 merged. "maktab drill" deleted by the owner, with
  `DRILL_DATABASE_URL` and the unused MongoDB store; the development
  database's store is named `nizmo-dev`.
- **2026-11-22:** The renaming finished outside the code too: HERE,
  Google Cloud, Drive, cron-job.org and Sentry say Nizmo, and the IDs
  that can't change are noted. How the "manage" split is built: one PR
  each, clients first, the old permission read as its parts until the
  grant for companies already there.
- **2026-11-22:** Clients split (#365): `clients.create`,
  `clients.edit` and `clients.delete` reuse two names records had until
  4 November; nothing stored keeps the old meaning, apart from older
  audit-log lines.
- **2026-11-22:** #365 merged. A fix found at the first customer's goes
  first, as #366 (`ATTENDANCE_PLAN.md` §14, §17.13): choosing who an
  employee number is, and the HR officer's own. The obligations split is
  #367.
- **2026-11-22:** #366 merged. What each part of `obligations.manage`
  covers, for #367: an obligation's details don't change once it's made,
  so editing is handing it to other people and moving it along.
- **2026-11-22:** #367 merged. The person filter on four lists, found in
  its walk-through, is fixed first, as #368 (`UI_PLAN.md`); then
  locations, lists and charges.
- **2026-11-22:** #368 merged. Rules between permissions (§5), approved
  as recommended: another area's needed permission ticked first, its own
  area's ticked with a note, softer needs a warning, roles already saved
  marked, and a names-only list for the four people pickers. They come
  before the rest of §2's splits: first the list of needs, for the
  owner's approval.
- **2026-11-22:** The list of needs (§5.3), proposed for the owner's
  approval: nine needs across areas, three softer ones, the four pickers,
  and three screens to fix as #368 was.
- **2026-11-22:** #369 merged, and the list of needs (§5.3) approved as
  written. The three screens it found are fixed first, as #370.
- **2026-11-22:** Checked against the code before building #370, the
  suggested names weren't refused after all: `GET /api/lists` gives them,
  and the filters' names, to anyone in the company. Two screens to fix,
  not three: an employee's history and its link on the Employees list.
- **2026-11-22:** Codex on #370: a permission held for a team reaches
  only the people its holder leads, so the History link and the page's
  tabs count it only for them; and a Salary tab without months says when
  its debts and settlements didn't load, rather than that there are none.
- **2026-11-22:** Codex on #370 again: without See employees, the page
  can't look the person up to know who leads them, so what's held for a
  team is asked for and its route, which looks them up, decides.
- **2026-11-22:** Codex on #370, a third time: when looking the person up
  fails other than by a refusal, the page doesn't know who leads them
  either, so the route decides there too, rather than the page saying it
  can't be opened.
- **2026-11-22:** #370 merged. Step 2, the names-only list for pickers,
  is next, as #371. Transferring a task held for a team was found to go
  to anyone but the company's Admins, where creating and reassigning keep
  to the team; the owner decided it keeps to the team too. And the check
  on saving now refuses a deleted account, as the list never offers one.
- **2026-11-22:** #371 merged. Step 3 goes one rule at a time, rule 1
  first, as #372. A read-only count first: none of production's 3 roles
  breaks rule 1, and it has no templates, so nobody's role stops saving.
- **2026-11-23:** #372 merged. Rule 3's warning is next, as #373. A
  read-only count first: of production's 3 roles, one would show it, the
  built-in Employee, which holds See salaries for the company without See
  employees. Nothing is refused for it: the note shows, and only a save
  that newly brings one asks to confirm. The owner was told. Rule 3's
  "It works, but" for See salaries now says what's lost, as an
  employee's history also shows salaries without See employees since
  #370.
- **2026-11-23:** #373 merged. Rule 2's notes are next, as #374, which
  also lets a row another one needs be unticked, asking first, where it
  was greyed: rule 1's needed rows too, as #372 kept them as rule 2's
  were.
- **2026-11-23:** #374 merged, and step 3 is done. Step 4 is next, as
  #375. Counted again, read-only: of production's 3 roles, still none
  breaks rule 1, and there are no templates, so nothing shows the mark
  today.
- **2026-11-23:** #375 merged. Before the splits, the owner chose the
  screen test the rules promised ("Kept true", §5.1), as step 5. Found
  to be about 280 calls on 45 company screens, it comes in parts: #376
  first, for the screens the remaining splits change.
- **2026-11-23:** Codex on #376: one path can carry two calls needing
  different permissions (reading a month's payroll, and saving it), and
  a "when" checked only that its permission was named somewhere on the
  screen. Each call is now a method and a path, and each "when" quotes
  the code that decides it.
- **2026-11-23:** #376 merged. The splits resume with locations, as #377.
  Adding a location has had its own permission, `locations.add`, since
  the Locations page, so it stays, as `lists.add` does, and
  `locations.manage` splits into two: `locations.edit` (details, pin and
  radius, and which is a client's HQ) and `locations.archive` (archiving
  and restoring).
- **2026-11-23:** #377 merged. The owner asked for `locations.add` to be
  named `locations.create`, as the table had it. It's done as #378, as a
  split into one with the splits' own machinery: a role still holding
  `locations.add` holds `locations.create`, so nobody loses access, and
  the rows are rewritten with the grant for companies already there.
- **2026-11-23:** #378 merged. Saved lists next, as #379: `lists.manage`
  splits into `lists.rename`, `lists.merge` and `lists.archive`, and
  adding stays `lists.add`. Unlike `lists.manage`, none of the three
  includes adding, as none needs it.
- **2026-11-23:** #379 merged. Charges next, as #380. `charges.collect`
  already has its own permission, so what `charges.manage` did, the
  service fee and leaving a cost off the bill, is named `charges.set`,
  as a split into one.
- **2026-11-23:** #380 merged. Client accounts next, as #381:
  `client_accounts.manage` splits into `client_accounts.view`,
  `client_accounts.invite` and `client_accounts.remove`. Inviting stays
  high-risk and asks for the step-up code; removing, which the table
  doesn't keep high-risk, no longer does.
- **2026-11-23:** #381 merged. Salary adjustments next, as #382:
  `salary_adjustments.manage` splits into `salary_adjustments.add` and
  `salary_adjustments.reverse`, which covers rolling back and reversing.
  Both stay high-risk.
- **2026-11-23:** #382 merged. Settlements next, as #383, the last of the
  table's splits: `settlements.manage` splits into `settlements.view` and
  `settlements.resend`. Then the grant for companies already there.
- **2026-11-23:** #383 merged, the last of the table's splits. The owner
  asked for status counts on All users and approved them with their
  canvas: §6, built next as #384, before the grant for companies already
  there.
- **2026-11-23:** #384 merged. The grant for companies already there
  next, as #385: one migration that replaces each role's and template's
  split permissions by their parts. Then the old codes are retired.
- **2026-11-23:** #385 built. Its database test found that reading a role
  holding both a split permission and one of its parts could narrow the
  part, so reading now keeps the wider scope, as the migration does. No
  role on the live database holds both.
- **2026-11-23:** #385 merged and live: the three built-in roles hold 30
  rows of parts, and no old rows. The old permissions retired next, as
  #386.
- **2026-11-23:** #386 merged and live, and §2 is done. The screen test
  goes on with the task screens, as #387. The rest, found to be about
  220 calls on 29 screens, comes in parts by area. Two kinds of row are
  added for them: a screen anyone in the company opens, which needs
  nothing, and a call not made here.
- **2026-11-23:** #387 merged. The obligation, record and document
  screens next, as #388, with the two tax pages, which ask the server for
  nothing: the statement is drawn on the server, and the export page
  gives a bookmark to run on the tax portal's own site.
- **2026-11-23:** #388 merged. Requests next, as #389, on its own: its
  attendance calls are built from a table of paths, which the test read
  as lists the page never asks for, missing its decisions and
  withdrawals. The test now reads such a table where it's used. The
  people screens follow.
- **2026-11-23:** #389 merged. The people screens next, as #390: a
  profile, one's own or someone else's; someone's cash advance; and Roles
  and access, which imports only a helper from the Super Admin's roles
  card, so the card's calls aren't made from it.
- **2026-11-23:** #390 merged. Attendance next, as #391, and check-in
  after it, as #392. Attendance sends its writes through a helper, `send`,
  and one of its tabs through its own, `act`, so the test reads a call's
  method from the call its path is given to; check-in's own calls are made
  from `lib/mobile`, through a sender the screen passes in, which #392
  teaches the test to follow. Attendance imports two of Requests' dialogs,
  asking for a permission and reporting a missing punch, from the file
  that also decides and withdraws: that file's other calls aren't made
  from it.
- **2026-11-23:** The owner agreed to two fixes before check-in, as #392,
  so check-in becomes #393. Roles and access borrowed one helper,
  `refusalOf`, from the Super Admin's roles card, as 14 other files did,
  so the test counted the card's 10 calls as the screen's, written down
  as not made here. The helper moves into `lib/api-error-text.ts`, beside
  the one it's like, and those rows go. And a not-here row whose reason
  is an import only checked that the import was there: a second import
  of the same file, taking more, would have left real calls marked as
  not made. The test now checks that the screen takes nothing else from
  that file, which keeps attendance's request dialog rows honest too.
- **2026-11-23:** #392 merged. Check-in next, as #393. Its own calls,
  registering a phone, checking in, face keys and photos, and the push
  token, are made from `lib/mobile`, through a `post` the screen passes
  in. Following every `lib` file was tried and dropped: it took tables of
  paths for calls, 20 on Tasks alone. So the test follows only a `lib`
  file that sends through a `post: Post` it's given, which is exactly
  `lib/mobile`'s three. Check-in imports one dialog from attendance's
  Requests tab, asking for a permission when late, so that tab's other
  calls aren't made from it.
- **2026-11-23:** #393 merged. Reading settings for the last part
  showed two forms the test couldn't see. A path a function builds, such
  as `nizmoAgainApi(…)`, wasn't read where it's used, and the builders in
  `lib` weren't read at all: six calls were missing on five screens
  already in the table, the assignee lists on new task, a task, new
  obligation and an obligation, the raw template on new task, and a
  client's people. Each turned out gated as it should be, so nothing in
  the app was open; the test was blind to them. And the attendance
  calendar's helper takes its method as an argument of its own,
  `send(path, 'DELETE', …)`, which the test read as GET. #394 teaches the
  test both and writes the six calls down; settings and the home page
  follow as #395, the last part.
- **2026-11-23:** #394 merged. Settings and the home page next, as #395,
  the last part: settings' 64 calls, its client message page's 2 and
  terminal guide's 1, and the home page, which asks the server for
  nothing. The client message page hands the editor a function that
  builds the save path as a prop, so the test learns that form too:
  read by the prop's name where the editor calls it, as a PUT, not as a
  read where it's handed over.
- **2026-11-23:** #395 merged: the screen test is done, and with it the
  rules between permissions (§5). §5 and status counts on All users (§6,
  #384) marked done, with §5.2's steps. The names (§3) next, starting with
  a mockup of the name fields for the owner.
- **2026-11-23:** #396 merged. The name fields drawn for the owner, who
  asked for names of up to 40 characters, where they were 15: #397, before
  the rest of §3.
- **2026-11-23:** #397 merged: names of up to 40 characters. The owner
  approved the name fields' design the same day, written into
  `DESIGN.md` §5.3, and §3 is split into its steps (§3.1), starting with
  both languages kept (#398).
- **2026-11-23:** #398 merged: both languages kept (§3.1, step 1). From
  its Codex review, an unchanged name sent back with a form leaves a
  corrected Arabic as it is, and a company's Arabic name is in its audit
  log. Nizmo's list of names and the rules next, as #399.
- **2026-11-24:** #399 merged: Nizmo's list of names and the rules
  (§3.1, step 2), with 698 names where about 2,000 were planned. From its
  Codex review, El spaced before a guessed name is read as joined, and a
  number is kept. Step 3 split in two: the company's spellings learned
  (#400), then read by the forms (#401).
- **2026-11-24:** #400 merged: the company's spellings, learned (§3.1,
  step 3a), and a deleted employee's names in Arabic going with them.
  Their reading next, as #401: the server asked, as no screen asks until
  step 4, so the screen test lists the call with step 4's forms.
- **2026-11-24:** #401 merged: a name's suggestion, the company's
  spellings first (§3.1, step 3b). From its Codex review, a business's
  spellings are looked up without its business words. Step 4 split in
  three: Add employee (#402), an employee's page and one's own profile
  (#403), and a request to change one's own name (#404).
- **2026-11-24:** #402 merged: each name in English and in Arabic on Add
  employee (§3.1, step 4a), the two fields a building block. In it, the
  owner lowered a name's limit to 30 characters, from 40. From its Codex
  review, a suggestion longer than a name may be is asked to be
  shortened, and a new list of spellings starts with nothing under the
  keys. An employee's page and one's own profile next, as #403.
- **2026-11-24:** #403 merged: each name in English and in Arabic on an
  employee's page and one's own profile (§3.1, step 4b), with the note
  above a name missing a language as a building block. For a request to
  change one's own name, next as #404, the owner chose that the rest of
  one's own profile is saved as before while the name misses a language.
- **2026-11-24:** #404 merged: a request to change one's own name in
  English and in Arabic (§3.1, step 4c), which finishes employees' names
  in the forms. Its approval saves both, the Requests page shows both,
  and the rest of one's own profile is saved as before. From its Codex
  review, one's session keeps their name as it's stored where it's asked
  for. The flow found, and the PR fixed, a name saved before in Arabic
  only blocking every save of one's own profile. The Employees page next,
  as #405.
- **2026-11-24:** #405 merged: employees' names on the Employees page in
  the page's language (§3.1, step 5), with the ones still missing a
  language and a search finding either, the note above the list a
  building block. The owner chose a client's names' limits: 100
  characters for its own, as before, and 60 for its owner's. Clients'
  names in their form next, as #406.
- **2026-11-24:** #406 merged: a client's name and its owner's in English
  and in Arabic in its form (§3.1, step 6a), up to 100 and 60 characters,
  the note at the top naming which is in one language only. The Clients
  page next, as #407.
- **2026-11-24:** #407 merged: clients' names on the Clients page in the
  page's language (§3.1, step 6b), with the ones still missing a language
  and a search finding either, which finishes clients' names. The
  company's name next, as #408.
- **2026-11-24:** #408 merged: the company's name in English and in
  Arabic (§3.1, step 7a), in the Super Admin's company dialog, 2 to 50
  characters, and an Admin's Company settings saying while it's in one
  language only that Nizmo's team adds the other, as the owner chose. The
  company's name shown in the page's language next (step 7b).
- **2026-11-24:** #409 merged: the company's name in the page's language
  to its people and its clients (§3.1, step 7b): the side bar, the account
  menu, Company settings' logo card, the client's area's top bar, and the
  payslip, settlement, client statement and tax position statement. The
  session keeps it in both languages and catches it up on its minute's
  check, and, from its Codex review, the side bar and the account menu
  read the live session, so a name Nizmo's team completes shows without
  signing in again. The Super Admin's screens next, as #410 (step 7c).
- **2026-11-24:** #410 merged: the company's name in the page's language
  on the Super Admin's own screens for companies (§3.1, step 7c-1): the
  company switcher, found by either language and in the page's order, the
  side bar's name while looking at one company, from the company the page
  is drawn for, the Companies page, its search in either language and Sort
  by name in the page's language, a company's settings and payments
  headings, and the preview note. The company columns and selects of the
  other screens next, as #411 (step 7c-2).
- **2026-11-24:** #411 merged: the company's name in the page's language
  in the company columns and selects of the other screens (§3.1, step
  7c-2): All users, the audit log, check-ins, clients, places, records,
  the client pickers, Add employee, Copy roles, role change requests,
  access reviews and template offers, the selects in the page's order, and
  All users' search finding a company by either language. This finishes
  the company's name (step 7). The other screens' names next (step 8).
- **2026-11-24:** #412 merged: the pickers and filters the screens share
  name people and clients in the page's language (§3.1, step 8a): the
  assignee checklist on New task, its bulk upload's rows, Transfer, New
  obligation and an obligation's Edit; the employee filter of the tasks,
  obligations, costs and requests lists; the client and place filters of
  the tasks and costs lists; and the client pickers of New task, Edit
  details, places and charges. Each list in the page's order, a person
  found by either language. The tasks screens next.
- **2026-11-24:** #413 merged: the tasks screens name people and clients
  in the page's language (§3.1, step 8b): the tasks list's assignees, or
  who assigned it on one's own list, and the client under each title; a
  task's page, its assignees, who assigned it, its location's client, its
  client and the note on someone deleted; Edit details, the costs'
  settlements, the penalty's person, and Transfer's lines on the money
  held for it, whose preview now gives each name in both languages. The
  bulk upload's template and file next.
- **2026-11-24:** #414 merged: the bulk upload's template lists its people
  and clients in the language it's downloaded in, in that language's order,
  and each location's client in it; a file's client is found by its
  English or its Arabic name, any case (§3.1, step 8c). Obligations next.
- **2026-11-24:** #415 merged: obligations name people in the page's
  language (§3.1, step 8d): the obligations list's assignees, and an
  obligation's page, who it's for, who assigned it, and the note on
  someone deleted. Records and the documents next.
- **2026-11-24:** #416 merged: records and a client's page name clients
  and people in the page's language (§3.1, step 8e): the records list
  and a record's details, Add record's client picker in the page's order
  (an Arabic page's first 50 by their Arabic), the records search by a
  client's Arabic name, and a client's own page, its heading and its
  owner. The documents next.
- **2026-11-24:** #417 merged: the payslip, the settlement and the
  client's statement name people and clients in the page's language
  (§3.1, step 8f): whom a payslip or a settlement is issued to, and a
  statement's client and its owner, on the sheet and in the page's
  heading. The tax statement next, as 8g.
- **2026-11-24:** #418 merged: the responsible accountant and the tax
  statement name people and clients in the page's language (§3.1, step
  8g): the accountant on a client's Tax position, its picker in the
  page's order, the client's area's home and Contact on WhatsApp, and
  the tax statement, whose client is named in the page's language on the
  client's page's copy. Attendance next.
- **2026-11-26:** #419 merged: attendance's days and punches name people
  in the page's language (§3.1, step 8h): the Person select Days and
  Punches share, in the page's order; whose each day and punch is; and
  Add punch's people. Attendance's exceptions, requests and face tabs
  next, as 8i.
- **2026-11-26:** #420 merged: attendance's exceptions, requests and face
  tabs name people in the page's language (§3.1, step 8i): every kind of
  exception and the decided list, a day's late arrivals in the page's
  order, the dialogs that ask why, Approve overtime ahead's people, and
  the Face tab's photos, people and overdue re-verifications. The import
  and numbers tabs and attendance's settings next, as 8j.
- **2026-11-26:** Step 8j split in two: the Numbers tab and work
  locations as 8j, the work calendar and the policy preview as 8k. The
  registered phones are listed on the Requests page, so they go with
  requests.
- **2026-11-26:** #421 merged: attendance's numbers and work locations
  name people in the page's language (§3.1, step 8j): whose each terminal
  number is, the Numbers tab's person pickers in the page's order, the
  Remove dialog, and a work location's people in its row and its Choose
  people picker. The work calendar and the policy preview next, as 8k.
- **2026-11-26:** #422 merged: the work calendar and the policy preview
  name people in the page's language (§3.1, step 8k): who works which
  schedule and Move people, in the page's order, withdrawing a planned
  move, and the people a policy change would move. Requests next, with
  flagged punches and the registered check-in phones, after #423, which
  keeps a row's words whole on a phone (`UI_PLAN.md`).
- **2026-11-26:** #423 merged: a row's end side goes under its title
  where it doesn't fit beside it, so a row's words stay whole on a phone
  (`UI_PLAN.md`; `DESIGN.md` §5.5, Rows). Requests next (§3.1, step 8),
  with flagged punches and the registered check-in phones.
- **2026-11-26:** Step 8l written: the Requests page and its history name
  whose each request is, and the person a role request is for, in the
  page's language; who decided one waits for the last step.
- **2026-11-26:** #424 merged: the Requests page names whose each
  request is in the page's language (§3.1, step 8l). The names plan is
  paused here, at the owner's request, for new points that start now.
  Payroll, with the costs and charges lists, is next when it resumes.
- **2026-11-26:** The owner's points of 26 November written as §7, from
  their first answers: old punches and the policy, with Recalculate on
  the Payroll page; the contract start date; owners; limits on requests;
  salary advances; rating finished work; obligations with a client. Seven
  questions left in §7.9, with the order proposed in §7.8.
- **2026-11-26:** The owner's second answers, and §7 decided: the
  contract start date gets a permission of its own; owners are set by the
  Super Admin or the company's Admin; points are 1 to 10; last month's
  days may be asked for while its payroll is a draft; how far ahead for a
  day off (1 month) and how far back for a mission (7 days) are policy
  numbers; no limit on missing punches for now. The law's limit on
  installments waits for the owner's review (§7.9).
- **2026-11-26:** An Owners list added to §7.3, at the owner's ask:
  beside Employees in the side menu, in its look; owners leave the
  Employees list.
- **2026-11-26:** Owners can't be given tasks or obligations (§7.3), at
  the owner's word; the Owner switch waits until theirs are moved.
- **2026-11-26:** Step 1 written (§7.2, How it's built): the permission
  and its grant, the date on Add employee, changing it, what moves with
  it, and where it shows.
- **2026-11-26:** Step 2 written (§7.1, How it's built): Recalculate this
  month on a draft month of the Payroll page, for whoever may save the
  draft; it reworks the month's days, then the register. The owner chose
  to add it to #425, merged with step 1 tonight.
- **2026-11-26:** #425 merged: the contract start date (§7.2, step 1)
  and Recalculate on the Payroll page (§7.1, step 2), together, at the
  owner's word. Owners (§7.3) are next, in their own PRs: the owner's
  answers added there, a permission of its own to set them, and from the
  month they're marked.
- **2026-11-26:** Owners (§7.3, How it's built) planned in three PRs:
  3a the mark, its permission and pay; 3b what owners aren't asked for,
  and the pickers; 3c the Owners list.
- **2026-11-26:** 3a built (#426): the buttons say Add to owners and
  Remove from owners, and the row says since which month, or No.
- **2026-11-26:** 3a, after Codex's review of #426: an obligation awaiting
  review is open work too; months are told apart by their calendar month,
  whatever the company's time zone becomes; and a settlement in a month
  they're an owner counts nothing earned or paid.
- **2026-11-26:** 3a, after Codex's second review of #426: adding or
  removing an owner is refused while the payroll of this month or a later
  one is approved, not this month's alone.
- **2026-11-26:** 3a, after Codex's third review of #426: adding or
  removing an owner is refused once their contract has ended with a final
  settlement for this month or a later one.
- **2026-11-26:** #426 merged: owners' mark, its permission and pay
  (§7.3, step 3a), after five of Codex's findings were fixed. 3b is next:
  what owners aren't asked for, and the pickers.
- **2026-11-26:** 3b split in two: 3b1 the requests and the day-off
  balance, 3b2 the pickers, attendance's person picker and reminders.
- **2026-11-26:** 3b1 built (#427). My attendance, still in an owner's
  side menu, added to 3b2.
- **2026-11-26:** #427 merged (3b1). 3b2 next.
- **2026-11-26:** 3b2 decided further: a repeating obligation still to
  make its next one refuses marking its person an owner, and Reassign
  is offered on any open obligation.
- **2026-11-26:** only Admins can be owners, marked by an Admin or the
  Super Admin, and an owner's role stays Admin; added to 3b2.
- **2026-11-26:** Codex's two findings on #428: any owner can still be
  taken off, and the work's people are read under its hold.
- **2026-11-26:** Codex's third finding on #428: the overnight run gives
  an owner no next one either.
- **2026-11-26:** Codex's fourth finding on #428: a transfer checks
  everyone its copy goes to, not only those added.
- **2026-11-26:** #428 merged (3b2). 3c next.
- **2026-11-26:** 3c decided further: the Owners list's icon is Crown,
  and an Admin is added to the owners from their details alone.
- **2026-11-26:** #429 merged (3c). Owners (§7.3) done; the limits on
  requests (§7.4) next.
- **2026-11-26:** §7.4 split into 4a, 4b and 4c. Day off's months ahead is
  in the attendance policy, and one month ahead of 26 November is 26
  December (decided).
- **2026-11-27:** Payday and the attendance period (§7.10) decided, from
  Omar's case: an attendance cut-off, approving after the period's end,
  payday on a day or the month's last day, in its own month or the month
  after, moved to the working day before or after a day off, and changed
  for one month, with its period, for a one-off such as Eid. It comes
  before the limits on requests (now fifth), whose first day follows the
  period. The live company's payday becomes the month's last day; its
  period is open (§7.9).
- **2026-11-27:** The live company's payday decided instead: day 1, in
  the month after, with the calendar month as its period, changed once
  10a has merged. §7.9 is back to one point.
- **2026-11-27:** Clearer words on Exceptions (§7.11) proposed, at the
  owner's ask: "Don't deduct" and "Deduct per policy" for Excuse and
  Accept, and "Present, no deduction" for Accept as it is. One small PR,
  before payday.
- **2026-11-27:** The words on Exceptions (§7.11) decided as proposed.
  §7.10 further: the same rules for a company without attendance in
  payroll, so the period moves to the Payroll settings as "Payroll
  closes"; a payday picked by hand stays where it's put; changing this
  month's payday is for whoever may approve payroll; and a payday that
  breaks the rule is refused, not warned about: the release moves every
  company onto settings that follow it, a new company starts with payroll
  closing on the month's last day and payday on the 1st of the month
  after, and approving is refused where one still breaks it. The other
  live company's settings are open (§7.9).
- **2026-11-27:** The other live company is paid on day 1 of the month
  after, too, so 10b's migration moves every company whose payday doesn't
  come after its close onto that. Steps 4 and 5 in one PR, at the owner's
  word, each step in its own commits.
- **2026-11-27:** How steps 4 and 5 are built (§7.10), before the code.
- **2026-11-27:** Steps 4 and 5 built (#430): as built in §7.10, with a
  leaver's attendance after their leaving month's period counted in their
  settlement, the payday route behind the step-up, and the settings'
  fields one under another on phones.
- **2026-11-27:** Codex's six findings on #430: an approved month's close
  checked against today's settings; approving read its period before
  holding the locks; settling attendance not yet measured; a month's
  close moved under an approved next month; settlements carried by the
  calendar month's end, not payday; the first payday on or after a date
  taken in month order. Each fixed, as built in §7.10.
- **2026-11-27:** Codex's second review on #430: a date's payroll month
  read before its lock was taken; a payday changed for a month checked
  only against the settings on approving; a month's attendance allowed
  to end in the month before; a settlement made with days after the
  close still waiting on a decision. Each fixed, as built in §7.10.
- **2026-11-27:** Codex's third review on #430: approving read the period
  before holding the company's settings; a day a final settlement counted
  could still change. Each fixed, as built in §7.10.
- **2026-11-27:** Codex's fourth review on #430: a marked day still
  counted by a payroll; a settlement's attendance read before the month
  locks; the close kept only where there were days after it. And, found
  fixing them, a contract ending on the month's last day counted its
  days after the close in no payroll and no settlement. Each fixed, as
  built in §7.10.
- **2026-11-27:** Codex's fifth review on #430: the list of check-ins to
  review went by a check-in's calendar month, hiding one after an
  approved month's close that could still be decided; a leaver's days a
  later payroll had already paid them for, their end recorded since,
  counted again in the settlement; and Change payday could change a run
  being marked paid meanwhile. Each fixed, as built in §7.10.
- **2026-11-27:** Codex's sixth review on #430: the work calendar, a
  schedule and the policy refused changes by the calendar month, so one
  after an approved month's close was refused though its month is open;
  a punch beside a settled day was refused whatever shift it was on; and
  a leaver's day a payroll froze without paying them counted no mission
  allowance, as freezing had cleared it. Each fixed, as built in §7.10.
- **2026-11-27:** Codex's seventh review on #430: in a draft month with a
  contract settled in it, Change payday still offered the attendance's
  last day and sent it, which the change refuses, so its payday couldn't
  be changed. Fixed, as built in §7.10.
- **2026-11-27:** #430 merged (steps 4 and 5). Clearer words on
  Exceptions (§7.11) and payday and the attendance period (§7.10) done;
  the limits on requests (§7.4) next, day off first.
- **2026-11-27:** Step 6 started, 4a first (day off): as built in §7.4.
- **2026-11-27:** Codex's first review of #431: a day off asked for far
  outside its days is refused before they're listed or their months
  locked, and asking waits on those locks as long as an import may hold
  them. As built in §7.4.
- **2026-11-27:** #431 merged (step 6a, 4a). Day off is asked for
  within its days, with the balance; every writer waiting for a month's
  lock as long as an import may hold it (ATTENDANCE_PLAN.md §12.1) next,
  then permission hours (4b).
- **2026-11-27:** #432 merged. Every writer waits for a month's lock as
  long as an import may hold it, and a test keeps it so
  (ATTENDANCE_PLAN.md §12.1); permission hours (4b) next.
- **2026-11-27:** Step 6 continues, 4b (permission hours): as built in
  §7.4.
- **2026-11-27:** #433 merged (4b). The attendance policy chooses when
  permission hours may be asked for: around the day, as before, or any
  day within day off's days with one month ahead; its dialog asks it as
  a choice between two. Missions (4c) next.
- **2026-11-27:** Step 6 continues, 4c (missions): as built in §7.4.
- **2026-11-27:** #434 merged (4c). Missions are asked for back as far as
  the policy allows, 7 days unless changed, and a year ahead as before;
  so the limits on requests (§7.4, step 6) are done. Obligations with a
  client (§7.7, step 7) next.
- **2026-11-27:** Step 7 started: 7a, an obligation's client, then 7b,
  the client's page's Obligations section (§7.7). A client with
  obligations is archived rather than deleted, as one with tasks or
  records is.
- **2026-11-27:** #435 opened (7a). Codex's review: a Super Admin who
  picked a client and then switched company sent the last company's; the
  pick now keeps its company, and none is sent in another.
- **2026-11-27:** #435 merged (7a, an obligation's client); its migration
  applies to production with the merge. 7b, the client's page's Obligations
  section, next.
- **2026-11-27:** 7b dropped, as the owner decided: no Obligations section
  on a client's page. Step 7 is done with 7a (#435). Salary advances (step
  8) are next, once the owner has reviewed §7.9.
- **2026-11-27:** 7b, as the owner asked instead of a section: View
  obligations beside View tasks on a client's details, opening the
  Obligations list filtered to the client.
- **2026-11-27:** #436 merged (7b, View obligations on a client's page), so
  step 7 is done. Salary advances (step 8) are next, once the owner has
  reviewed §7.9.
- **2026-11-27:** The owner decided the law's limit on installments
  (§7.9): 10% of the net after income tax and social insurance, Block
  unless changed to Warn, no cap at payroll, and a question at a
  contract's end. Payroll deductions added (§7.12): income tax and social
  insurance percentages, 0 unless changed, and more named deductions, a
  fixed amount or a percentage, before salary advances (§7.8).
- **2026-11-27:** The owner's answers: an installment's limit is of the
  net after all payroll deductions and is 10% unless changed, with no
  ceiling, as a company may be outside Egypt; Block or Warn is a choice;
  installments kept going after someone leaves stay on their record as
  money owed, marked paid when received.
- **2026-11-27:** The owner agreed to a per-person setting for each payroll
  deduction on an employee's page (§7.12).
- **2026-11-27:** A salary change's payroll (§7.13): a starting salary of 0
  outlived the salary set after it, on two November payslips. Changing a
  salary will ask whether it's this month's payroll or next month's, and a
  month's salary holds from its 1st. Before payroll deductions (§7.8).
- **2026-11-27:** §7.13: the salary set last holds from its month's 1st
  whichever month a salary entered before it is dated in, so one set for
  next month gives way to this month's set after it, as their page shows
  the salary set last. One PR, #437.
- **2026-11-27:** §7.13, Codex's review of #437: a salary's payroll refused
  saves nothing on the page, and the choice is for the months it names, a
  page left open past the 1st asking again once the month it named is past.
- **2026-11-27:** #437 merged (§7.13). November's payroll waits for the
  owner to press Recalculate before it's approved. No error in production
  after it.
- **2026-11-27:** Handing an obligation in (§7.14): a Team Leader given
  one had no Your submission on its page. It's for whoever it's assigned
  to, whatever their role, and a Team Leader on it still decides it. One
  PR, after #437.
- **2026-11-27:** Who approves what (§7.15): tasks and obligations already
  have their own. Correct attendance and Prepare payroll keep what they
  decide; access reviews get their own permission, instead of Assign
  roles, in a PR after §7.14's.
- **2026-11-27:** #438 merged (§7.14): an obligation is handed in by
  whoever it's assigned to. No error in production after it. §7.15's
  access reviews are next.
- **2026-11-27:** §7.15: how access reviews get their own permission,
  `employees.review_access`, given to every role holding Assign roles.
- **2026-11-27:** #439 merged (§7.15): access reviews are answered with
  Answer access reviews, given by its migration to every role holding
  Assign roles. Its migration in production is checked after the deploy.
- **2026-11-27:** §7.12 decided: the percentages are of the month's pay
  before them; a flat percentage each for now, brackets and the insured
  wage later; the 25% limit on all debts a company setting, checked when
  an advance is asked for and warned of on the Payroll page.
- **2026-11-27:** §7.12, how payroll deductions are built: the company's
  on a card of their own (9a, planned for PR 440), then each person's
  (9b); brackets later; the 25% limit with salary advances. Whether a
  final settlement takes them is open.
- **2026-11-28:** §7.12, 9a: Codex's two findings on #440 fixed: the
  deductions card keeps what's typed while a save is on its way, and takes
  up a copy read again while nothing's typed.
- **2026-11-28:** #439 in production: its migration is applied, and the 2
  roles holding Assign roles hold Answer access reviews too. No error in
  production after #437, #438 or #439.
- **2026-11-28:** #440 merged (§7.12, 9a): payroll deductions, the
  company's income tax, social insurance and its own, on a card on the
  Payroll tab and as payslip lines on months not approved yet. Its
  migration in production is checked after the deploy. 9b, each person's,
  is next for deductions.
- **2026-11-28:** §7.16, a Team Leader's obligations: My obligations and
  My team's obligations, two tabs on the Obligations list as Tasks has,
  in a PR after #440.
- **2026-11-28:** #440 in production: its migration is applied (the last
  one applied), `PayrollDeduction` has RLS on and holds no rows, as no
  company has set a deduction yet, and `PayrollRun` has its new column.
  No error in production since.
- **2026-11-28:** #441 merged (§7.16): a Team Leader's Obligations list
  has My obligations and My team's obligations, as Tasks has. Production
  is checked after the deploy. Next for the owner to pick: 9b, each
  person's deductions, or another point.
- **2026-11-28:** #441 in production: the deploy is live on it and CI on
  main passed. It has no migration. No error in production since.
- **2026-11-28:** §7.12, 9b planned: each person's deductions on their
  profile, as the company, their own figure, or not applied, stored with
  an approved month; the company's card puts anyone back on its figure
  when it changes how one is taken. One PR after #441.
- **2026-11-28:** #442 merged (§7.12, 9b): each person's deductions on
  their profile, as the company, their own figure, or not applied, taken
  on payslips not approved yet and kept with an approved month. Its
  migration in production is checked after the deploy. Left for later:
  income tax's brackets and the insured wage, the 25% limit with salary
  advances, and whether a final settlement takes deductions (the owner's
  to decide).
- **2026-11-28:** §7.17, a Team Leader's task notifications: one about a
  task of the team's, not their own, opens My team's tasks, as #441 did
  for obligations. One PR after #442.
- **2026-11-28:** #442 in production: the deploy is live on it and CI on
  main passed. Its migration is applied (the last one applied),
  `PersonDeduction` has RLS on and holds no rows, and `PayrollRun` has
  its new column. No error in production since.
- **2026-11-28:** #443 merged (§7.17): a Team Leader's notice about a
  team member's task opens My team's tasks, with it picked out, as
  Obligations' do. Production is checked after the deploy. Next in the
  order (§7.8, step 9): salary advances (§7.5), Custody's new name first.
- **2026-11-28:** §7.5 in steps: Custody's new name first, then the
  policy and its permissions, asking and approving, paying back, and
  managing and a contract's end.
- **2026-11-28:** #443 in production: its first production build failed
  on Vercel, which couldn't download the Noto Sans Arabic font from Google
  while building (the same code had built as a preview), and the live site
  stayed on #442's. Redeployed, at the owner's choice, it built and is
  live. It has no migration. No error in production since.
- **2026-11-28:** #444 merged (§7.5, step 1): in English, Cash advances
  are Custody, as they're العُهد in Arabic, so "advance" is left for the
  Salary advance. Only words change. Production is checked after the
  deploy. Next: step 2, the policy and its permissions.
- **2026-11-28:** §7.5, step 2 is the policy alone: the Salary advances
  card on Company Settings' Payroll tab, with the law's 25% limit on all
  debts together. The permissions to approve and to manage move to steps
  3 and 5, where they're first checked. DESIGN.md has the card's entry.
- **2026-11-28:** #444 in production: the deploy is ready on 0e60cc4, CI
  on main is green, and there are no runtime errors.
- **2026-11-28:** #445 merged (§7.5, step 2): the Salary advances card on
  Company Settings' Payroll tab. Production is checked after the deploy.
  Before step 3, the owner asked for a switch to hide what's left of
  permission hours, everywhere it's shown (§7.18), as #446. For step 3,
  the owner said Start to its outline: asking (3a), then approving with
  its permission (3b), the limits measured against the monthly salary
  less the payroll deductions.
- **2026-11-28:** #445 in production: the deploy is ready on 4fc7351, CI
  on main is green, and there are no runtime errors. The
  salary_advance_policy migration finished: both companies have the six
  columns on their defaults, with the database's range check. #446 (§7.18)
  is open.
- **2026-11-28:** The owner showed 1 to 19 November reading No schedule on
  the Attendance page: the company's policy and schedules started on 20
  November. At the owner's choice (§7.19), the four start dates were moved
  to 1 November on production, and the owner recalculates November. A
  company's first policy and first schedule will suggest the month's
  first day, in a PR after #446.
- **2026-11-28:** #446 merged (§7.18): the Attendance tab's switch to
  hide what's left of permission hours. Production is checked after the
  deploy. §7.19 is next, then salary advances' step 3a.
- **2026-11-28:** §7.19's suggestion settled: the first day of the
  payroll month today is in, by when payroll closes, or the next month's
  where it's approved. DESIGN.md has its entry. #447.
- **2026-11-28:** #446 in production: the deploy is ready on 0e59875, CI
  on main is green, and there are no runtime errors. The
  permission_left_shown migration finished, and both companies show what's
  left. The owner recalculated November's attendance: 1 to 19 November
  are measured now, none left without a schedule. November's payroll
  draft is still to be recalculated. #447 (§7.19) is open.
- **2026-11-28:** #447 merged (§7.19): a company's first policy and first
  schedule start on the payroll month's first day unless changed.
  Production is checked after the deploy. Salary advances' step 3a is
  next.
- **2026-11-28:** §7.20 decided: permission hours' calendar offers only
  what may be asked for. The live company's policy was set to any day,
  at the owner's choice. Salary advances' step 3a is set aside until
  #448 is merged, and becomes #449.
- **2026-11-28:** #447 in production: the deploy is ready on b5aa9c4, CI
  on main is green, and there are no runtime errors. November's payroll
  draft was last worked out on 27 November, before this morning's
  attendance fix, so the owner was reminded to recalculate it.
- **2026-11-28:** §7.20 built: 20 controls, each caught by a test.
- **2026-11-28:** §7.20 widened, at the owner's word: every request from
  the payroll month's first day, last month's while its payroll is a
  draft; missions lose their days back. In #448 with the calendar fix.
- **2026-11-28:** §7.20, as built: last month stays open until its
  payroll is approved, whether or not its draft was saved, so the 1st of
  a month isn't closed to a punch missed the day before; and no request
  goes before the company's first attendance policy once it's in force,
  which keeps the live company at 1 November, and makes permission
  hours' own floor at it needless, so it goes. Tests that ask for
  missions in an approved October ask as they could while it was open.
  39 controls, each caught by a test.
- **2026-11-28:** #448, after Codex's review: permission hours' first
  day reads each day by the policy in force on it, as asking does, and
  stops at the first day too late; a mission's days are read again
  holding its months' locks, as a day off's are, so a payroll approved
  meanwhile can't let one through. 42 controls, each caught by a test.
- **2026-11-28:** #448 merged (§7.20): every request from the payroll
  month's first day, last month's until its payroll is approved, and
  calendars that offer only what may be asked for, after Codex's two
  findings were fixed. Salary advances' step 3a is next, as #449.
- **2026-11-28:** #448 in production: the deploy is ready on 699b01e, CI
  on main is green, and the only errors are sign-in refusals, the old
  MFA_REQUIRED and a sign-in paused after wrong tries, not faults.
  November's payroll draft still wants a Recalculate.
- **2026-11-28:** §7.5, step 3a started: its `DESIGN.md` entry, Asking
  for a salary advance (§5.5), in its own commit. Step 3 is split into
  3a, asking (#449), and 3b, approving.
- **2026-11-28:** §7.5, step 3a built (#449): Salary advance in New
  request on the Requests page, for whoever is in a company with Payroll
  and isn't an owner. What may be asked for is worked out by the server
  and read by the dialog from a route of its own: the net pay is the
  salary in force today less the payroll deductions, their own where
  they have them; other debts are what's owed on outstanding debts, as
  a payslip takes it back, with the largest installment of each other
  open advance. The months worked count from the first hiring; someone
  with none recorded isn't offered one. Asking is checked again by the
  dialog's own rules holding the person's row, and keeps the figures,
  which limit it was sent over, and the consent, its words written by
  the server in the language shown. A table of its own with checks and
  RLS, which signals the Requests page as the other kinds do. On Mine
  only until 3b; withdrawn while it waits, asked first. 40 controls,
  each caught by a test.
- **2026-11-28:** #449 merged (§7.5, step 3a): asking for a salary
  advance, on the Requests page, with Codex's review finding nothing.
  Step 3b, approving, is next.
- **2026-11-28:** #449 in production: the deploy is ready on 6fe9b14, CI
  on main is green, and the only errors are the old MFA_REQUIRED sign-in
  refusals, not faults. The salary_advances migration finished: the
  SalaryAdvance table is there with RLS on and its three live triggers,
  and holds no advances yet. November's payroll draft still wants a
  Recalculate.
- **2026-11-28:** §7.21 added at the owner's request: Delete for a
  location no task has used, beside Archive or Restore, for whoever may
  archive locations; one a task has used is archived as before.
  `DESIGN.md` first, in its own commit.
- **2026-11-28:** §7.21 built (#450): Delete in a location's row menu,
  last, in the danger colour, beside Archive or Restore, for whoever may
  archive locations, only where no task has used it, open or finished;
  never a client's HQ. The lists say which locations a task has used. The
  server holds the location's row while it checks again: a task added
  meanwhile keeps it, refused in the page's language, and a task added or
  moved to one being deleted waits and is told it isn't there. In the
  audit log as "Deleted location", with the location as it was. 24
  controls, each caught by a test.
- **2026-11-28:** §7.22 added at the owner's request: a location's check
  radius shown only in its own form, with the system's distance as its
  default; in #450 with §7.21. `DESIGN.md` first, in its own commit.
- **2026-11-28:** §7.22 built (#450): a location's check radius only in
  Add location and Edit location, wherever they open, with the system's
  distance as its default in the hint, the placeholder and the circle;
  the fixed 70 is gone. The lists of locations and the client's form have
  none; editing a client keeps its HQ's radius, and a new client's HQ
  takes the default. The server sends a location's radius only to
  whoever may edit locations, and the default only to whoever may add or
  edit them. 21 more controls, each caught by a test.
- **2026-11-28:** §7.21, at the owner's ask: deleting a location is a
  permission of its own, locations.delete (Delete locations), not
  locations.archive's. Its migration gives it to every role and template
  holding locations.archive; locations.archive is Archive and restore
  locations again. In #450. `DESIGN.md` first, in its own commit.
- **2026-11-28:** §7.21's permission of its own built (#450):
  locations.delete, Delete locations (code 96; the catalogue's version
  17), beside locations.archive, which is Archive and restore locations
  again. The row menu, the route and the service each ask for it, so
  holding only one, the other isn't offered. Its migration gives it to
  every role and template holding locations.archive, the built-in
  Admin's among them, and the roles it changes reload once. 27 more
  controls, each caught by a test.
- **2026-11-28:** #450 merged (§7.21, §7.22): Delete for a location no
  task has used, with a permission of its own, Delete locations, and a
  location's check radius only in its own form, with the system's
  distance as its default. Codex's review found nothing, at f2a674b and
  again at 26bb0fd. Its migration gives Delete locations to whoever may
  archive locations; production's check is next.
- **2026-11-28:** §7.23 added at the owner's go: Exit preview that always
  ends, or says why. It sends the change itself rather than through
  next-auth's `update()`, which does nothing once a failed background
  check has emptied the page's copy of the session; the whole page loads
  again once it has ended; a toast says when it couldn't, and the button
  can be pressed again. Starting a preview the same way, and the server
  clears it before its audit line. `DESIGN.md` first, in its own commit.
- **2026-11-28:** §7.23 built: Exit preview, and starting a preview from
  the company's roles, send the change to the session's route
  themselves (`lib/session-update.ts`), look at the session that comes
  back, and load the whole page again only once it's as asked; Exit
  preview's toast says when it couldn't, and the button can be pressed
  again. The server clears the preview before its audit line, and a
  line that can't be written goes to the server's log. 21 controls, each
  caught by a test.
- **2026-11-28:** #450 checked in production: its deploy is ready, the
  checks on `main` passed, and no errors since. Its migration finished:
  every role holding Archive and restore locations now holds Delete
  locations too, at the company's scope; no template names either.
- **2026-11-28:** §7.23 point 6 added from Codex's review on #451: once
  a preview has started or ended, the whole page loads again without the
  browser's own question about unsaved edits, which, after the page had
  asked already, could keep the Super Admin on a page with no note while
  the preview was on. `DESIGN.md` first, in its own commit.
- **2026-11-28:** §7.23 point 6 built (f45d74f6): `lib/replace-page.ts`
  listens as soon as the dashboard's shell loads, before every page's
  own question about unsaved edits, and stops them only once a preview
  has started or ended. When it didn't, every question stays. 11
  controls, each caught by a test.
- **2026-11-28:** #451 merged (§7.23): Exit preview always ends the
  preview, or says why, and starting one works the same way, whatever
  the page's copy of the session says. Neither asks again on the way
  once it has started or ended. Codex's review had one finding at
  bb80c8c, fixed in f45d74f, and found nothing at b0ed935. Production's
  check is next.
- **2026-11-28:** #451 checked in production: its deploy is ready, the
  checks on `main` passed, and no errors since.
- **2026-11-28:** §7.24 added at the owner's ask, Proposed: a task's
  check-in, once its location is Correct, as the day's first fingerprint
  when the day has no other, behind a switch in the company's settings.
  Eight suggestions, and seven questions open for the owner.
- **2026-11-28:** §7.5 step 3b planned, at the owner's Start: approving a
  salary advance on To review with Approve salary advances (code 97,
  high-risk), given to the built-in Admin role; the months and the first
  installment within asking's limits; how it's paid, Cash or Bank
  transfer; the table only added to; whoever may approve told of one
  asked for, and whoever asked of the decision. Open: installments
  approved before step 4. `DESIGN.md` first, in its own commit.
- **2026-11-28:** §7.5 step 3b built (#452): approving and rejecting a
  salary advance on the Requests page, as planned. 58 controls, a flow of
  47 checks in English and Arabic, and the full check clean. Still open
  for the owner: installments approved before step 4.
- **2026-11-28:** #452, from Codex's review: a salary advance's
  notification opens the Requests page on its own tab and status.
- **2026-11-28:** #452 merged (16fb38c): approving and rejecting a
  salary advance, after Codex's one finding was fixed. Step 4, paying
  back, is next; the owner's answer on installments approved before it
  is still open.
- **2026-11-28:** §7.5, step 4 planned (the owner said Start step 4):
  paying back from payslips, one installment a month in order, taken in
  full, counted when the month is approved; a moved-on month answers the
  owner's open point the suggested way. The balance on the profile.
  `DESIGN.md` §5.5, Paying back a salary advance (75564902).
- **2026-11-28:** #452 in production: the deploy READY on 16fb38c, CI on
  main green, and no runtime errors. Its migration finished: the new
  columns and the decision's check are there, and both built-in Admin
  roles hold Approve salary advances. No salary advances yet.
- **2026-11-28:** #453 opened: §7.5, step 4, paying back, built as
  planned and checked (40 controls, 27 flows, the full check clean).
- **2026-11-28:** #453 merged (1b9e2b94): paying back a salary advance
  from payslips, and the balance on the profile. Codex's review found
  nothing at 6fe477c. Step 5, managing one and a contract's end, is next
  once the owner asks. Production's check is next.
- **2026-11-28:** §7.5, step 5 planned (the owner said Start step 5), in
  two PRs as the owner answered: 5a, managing, now; 5b, a contract's end,
  after it. Settling early either way, picked each time: received in
  cash or by bank transfer, or taken by the next payroll in one line.
  Moving the next installment to a later payroll month only. `DESIGN.md`
  §5.5, Managing a salary advance (baf6ffe2).
- **2026-11-28:** #453 in production: the deploy READY on 1b9e2b94, CI on
  main green, and no runtime errors. Its migration finished: how many
  installments are taken and when it was repaid are there, with the check
  that holds them. No salary advances yet, and no payroll month approved.
- **2026-11-28:** §7.5 step 5a built (#454): settling a salary advance
  early, received or by the next payroll, and moving its next
  installment to a later payroll month, on the profile's card, with
  Manage salary advances. 57 controls, a flow of 46 checks in English and
  Arabic, and the full check clean. 5b, a contract's end, is next once
  the owner asks.
- **2026-11-28:** Codex's three findings on #454 fixed: managing is checked
  against all the dialog showed, how it's settled and the month its next
  is due in too; neither dialog stays open on one read again repaid; and
  asking counts all that's left of one settled by the next payroll among
  the other debts.
- **2026-11-29:** §7.5 step 5b planned with the owner's answers: at a
  contract's end, one question for all of a person's salary advances
  being paid back, take what's left from the settlement or keep the
  installments going; what isn't taken stays owed on the salary advance,
  marked received with Settle early. One PR, after #454.
- **2026-11-29:** §7.5 step 5b built: at a contract's end, take what's left
  of a person's salary advances from the final settlement, after their
  debts, or keep the installments going; what isn't taken stays owed on
  the salary advance, marked received with Settle early. 75 controls, a
  flow of 37 checks in English and Arabic, and the full check clean. Its
  PR opens once #454 is merged.
- **2026-11-29:** #454 in production: the deploy READY on 518e94df, CI on
  main green, and no runtime errors. Its migration finished: how one was
  settled and where its next installment was moved are there, and both
  Admin roles hold Manage salary advances. No salary advances yet.
- **2026-11-29:** Codex's four findings on #455 planned: one settled by
  the next payroll and kept stays so while payroll may take it; taken in
  full, the installments payslips took are kept; one approved while End
  contract is open is asked about; and the settlement's figures aren't
  left busy.
- **2026-11-29:** Codex's four findings on #455 fixed (842a226c): one
  settled by the next payroll and kept stays so while payroll may take it;
  taken in full, the installment the final settlement took it from is kept
  (a new migration, only added), so Paid back counts only what payslips
  took; one approved while End contract is open is asked about; and the
  settlement's figures aren't left busy. 93 controls, a flow of 51 checks,
  and the full check clean.
- **2026-11-29:** Codex's second review on #455 planned, four findings:
  no payslip takes an installment of one kept once they've left; ending
  holds the person first; managing compares what's left; and a Super
  Admin's ending audited as theirs. The owner said merge 455; it's merged
  once Codex's review is clean.
- **2026-11-29:** Codex's second review on #455 fixed (f85e54e9): payroll
  takes no installment of one kept once they've left, the month they left
  in included; ending holds the person first, so one approved meanwhile is
  refused as changed; Settle early and Move compare what's left; and a
  Super Admin's ending is audited as theirs. 101 controls, a flow of 51
  checks, and the full check clean.
- **2026-11-29:** Codex's third review on #455 planned, two findings:
  ending compares what's left of their salary advances with what End
  contract showed; and Settle early and Move hold the person first, as
  ending does. The owner said merge 455; it's merged once Codex's review
  is clean.
- **2026-11-29:** Codex's third review on #455 fixed (7af8eed6): ending
  compares what's left of their salary advances with what End contract
  showed, so one approved while it was open is refused as changed; and
  Settle early and Move hold the person first, as ending does, both as an
  update of their row does, so neither waits in a circle with a month's
  approval. 107 controls, a flow of 56 checks, and the full check clean.
- **2026-11-29:** The owner recalculated November's payroll draft (§7.13),
  so the two payslips paid at 0 are put right.
- **2026-11-29:** The owner decided §7.12's open point: a contract's final
  settlement takes the payroll deductions too, by the days worked, as a
  payslip would for those days. Planned as step 9c, one PR, `DESIGN.md`
  first, next in the order before rating finished work.
- **2026-11-29:** The owner asked for 9c, rating finished work and the
  names' last steps to be ready for merging tonight: stacked PRs, each on
  its own branch built on the one before (§7.8). Rating decided further
  (§7.6): Rate tasks and Rate obligations go to every role holding Review
  submitted tasks or Approve or reject obligations, at the same scope, and
  employees see their points with the tags and the note unless the
  company changes it.
- **2026-11-29:** #455 (§7.5, step 5b) in production: deployed and READY
  on fe983f1d, CI on main green, no runtime errors, both its migrations
  finished, their columns and checks there, and no salary advance ended
  with a contract yet. Salary advances (§7.5) are done.
- **2026-11-29:** 9c built (§7.12): a contract's final settlement takes
  the payroll deductions, by the days worked, as the month was approved
  with where it was, each kept with the settlement and shown in End
  contract, on the statement and in its email. A month taken as paid is
  taken as paid after its deductions. Deductions changed while End
  contract was open refuse the ending, to be worked out again. The
  company's deductions are read in an order that never changes, the id
  last.
- **2026-11-29:** Rating finished work (§7.6): `DESIGN.md` written first
  (9e88de35), and how it's built planned: a table of ratings held to its
  rules, work approved from now on marked as rated, Awaiting rating as a
  status, the two permissions given by migration, Rate later's reminder
  from a morning run, and the company's setting.
- **2026-11-29:** Rating finished work (§7.6), found while building it:
  the Super Admin rates without Rate later; an obligation's assignee no
  longer marks it completed; the bulk template's Points column hidden and
  empty; typed points shown only for work approved before ratings; a
  rating refused once the work has moved on.
- **2026-11-29:** A cost with no task (§7.25), Proposed: the owner's
  answers saved (approved first, paid from custody or on the payslip,
  added for oneself or by whoever pays costs, never linked to a task, a
  permission to see one's own on the Costs page), with three still open.
- **2026-11-29:** A cost with no task (§7.25), more of the owner's
  answers: a person's own money only, for oneself only (Add cost doesn't
  ask who it's for), and a receipt needed from an amount the company
  sets. The rest of the plan suggested, for the owner to check.
- **2026-11-29:** Names, step 8m (§3.1): the Payroll page and the Costs
  page's three lists in the page's language, each name sent in Arabic
  too. The client's area and the names written from then on follow.
- **2026-11-29:** A cost with no task (§7.25): who adds one back to the
  owner's first answer, for themselves and, by whoever pays expenses, for
  someone else. The suggestions follow it: nobody approves one they added,
  whoever added it may change or withdraw it, and whoever it's for is told
  when someone else adds one for them.
- **2026-11-29:** A cost with no task (§7.25), the owner's answers to the
  suggestions: the company's own bills are added the same way; receipts
  asked for only once the company turns it on; suggestions 1 to 8 agreed.
  The amount and date's checks, explained, and a bill the company paid
  itself, still open.
- **2026-11-29:** Names, step 8m (§3.1), as built: the days attendance
  changed after payroll was approved, whose payslips a send skipped, and
  the clients custody may be given for, in the page's language too.
- **2026-11-29:** A cost with no task (§7.25), the last answers: the
  amount and date's checks agreed; whoever may approve expenses may
  approve their own too, so none is left waiting; a company bill is added
  by whoever paid it and paid back to them, with no "paid by the company".
  Nothing left open: a mockup next.
- **2026-11-29:** §7.6, Codex's review on #457: a rated obligation moved
  back, rejected or approved again has its ratings and points taken back
  (archived, it keeps them); a rated task marked unpaid isn't reviewed
  again; what waits for one's rating is on one's own dashboard too; and
  Rate later after Rate now folds the card again. 8 controls.
- **2026-11-29:** §7.6, Codex's second review on #457: an obligation
  waits for its rating only by being approved; taking ratings back holds
  the work first, so a rating given at that moment is taken back too; and
  Rate later isn't on the Super Admin's card. 14 controls.
- **2026-11-29:** §7.6, Codex's third review on #457: paying a task holds
  it first, so paying again during a rating leaves it completed; and the
  card takes in someone added to the work while it's open. 17 controls.
- **2026-11-29:** §7.6, Codex's fourth review on #457: a team's rating
  tile opens the team's obligations; and Rate later asked for just before
  the morning's run waits for the next morning's, by the company's day.
  20 controls.
- **2026-11-29:** §7.26 added and done. The home page's overview was shown to
  anyone holding View tasks, so a company that gave it to its Employee role
  showed its employees the overview, with the whole company's bonuses and
  deductions. It's now for whoever also reviews tasks or sees others; others'
  pay goes with View employees, as far as it reaches; Create new task with
  Create tasks.
- **2026-11-29:** §7.26, the owner's choice: others' bonuses and deductions
  on the home page need Salary view, as far as it reaches, not View
  employees. A built-in Team Leader no longer sees their team's.
- **2026-11-29:** §7.26, Codex's review on #458: someone's own dashboard
  links its task numbers to their own tasks, which they count, not to
  everyone's they may see.
- **2026-11-29:** §7.25 approved: the owner approved the canvas. Its
  permissions (`expenses.add_own`, `expenses.approve`, `expenses.pay`, codes
  101 to 103) and two steps, 25a (an expense and its decision) and 25b
  (paying it back), are set out. Pay expenses is for the company only, so
  its migration gives it only to roles paying task costs for the company.
- **2026-11-29:** §7.25, step 25a, as it's built: Add own expenses is for
  oneself only (Own), as Ask for leave is, not for the company, and the
  permissions above now say so. Withdrawing one takes it away, as "It can be
  added again" says; the audit log keeps what it was. Whoever holds Pay
  expenses may add their own too, as Add cost offers them Myself. Approving
  and rejecting carry the expense's last change as Review showed it, so one
  changed meanwhile isn't decided unseen. A receipt is on one task cost or
  one expense, never both, and the orphan sweep keeps expenses' receipts.
- **2026-11-29:** §7.25, step 25a, the screens as built: the Costs page has
  an Expenses tab, with a count of those waiting on its tab, for whoever
  approves expenses or pays them back. It has search, a person and a status
  filter, three totals (waiting, approved, and paid back this month), the
  list, and Review. Whoever only adds their own sees My costs instead: their
  expenses and their task costs, with Change and Withdraw on one still
  waiting. Withdraw asks in place. Add cost is the header's main button on
  both. Pay expenses brings "Myself" or "Someone else" in Add cost. Ask for
  receipts is a card on the company's general settings, where cost names are
  offered: no or yes, and from what amount. Until step 25b, "paid back this
  month" counts by the day it was decided. A task cost now refuses a receipt
  that's already on an expense, as an expense refuses one on a task cost.
- **2026-11-29:** §7.25, step 25a, the owner's choice on #460: on the
  Expenses tab, one still waiting that the viewer added has Change and
  Withdraw beside Review, as on My costs. The server let whoever added one
  change or withdraw it already; the tab now offers it. Whoever may approve
  expenses still may approve their own, as before.
- **2026-11-29:** §7.25, step 25a, Codex's review on #460, seven findings:
  - **Pages, not a cap.** The Expenses tab and My costs listed the newest
    500 and filtered and summed only those. The list now comes a page of 50
    at a time, with the person, status and search asked of the server, and
    the totals summed over everything in reach; the person filter lists
    everyone with an expense there. My costs' Task costs come a page at a
    time too.
  - **One receipt, one owner, at once too.** A task cost and an expense
    sent at the same moment with the same receipt could both take it, the
    two tables' own unique receipts not seeing each other. Both now take a
    lock on the receipt before asking who has it, so the second waits and
    is refused.
  - **No HEIC.** The receipt picker offered HEIC, which uploads refuse; it
    offers only what can be uploaded.
  - **Costs' package.** The expenses' addresses are Costs', as the Costs
    page is, so a company without Costs reaches none of them.
  - **Paid from custody.** A task cost custody paid all of shows Paid on
    My costs, not To be paid.
  - **Review drawn again.** Changed meanwhile, Review shows the expense as
    it is now, so it can be decided.
  - **The Super Admin's Add cost.** With a company picked, the Super Admin
    has Add cost on the Expenses tab, for someone of the company only.
- **2026-11-30:** §7.25, the owner's choices on #460, from the approved
  mockup: an expense is named from the company's saved Cost names, as a
  task cost is, with optional details. Where the company keeps cost names
  to its list, the name is one of the list's; otherwise a typed name that
  is a saved one is linked to it all the same. The Expenses tab filters by
  cost name. Saved lists' Used counts expenses too, split in brackets for
  cost names, and merging moves them. Added: 25c, the expenses report (a
  statement like a client's, and Excel), after 25b; and linking typed task
  cost names, its own PR after #460.
- **2026-11-30:** §7.25, step 25a, Codex's second review on #460, two
  findings:
  - **Changed in two windows at once.** Two changes of one waiting expense
    sent together could both be kept, the second putting back a receipt
    the first had taken out of storage. A change now keeps to the expense
    as it was read, and as Change showed it, else it's refused as changed
    meanwhile, and nothing leaves storage; withdrawing too.
  - **The waiting count.** The Expenses tab's count of those waiting stayed
    as the page came after one was decided, added or withdrawn. The list
    now brings the count with it, and the tab shows that one.
- **2026-11-30:** §7.25, 25a, an expense's cost name, as built on #460:
  - **The audit log** keeps the cost name and its details as text, not the
    saved name's id, so an entry reads the same after the name is renamed.
  - **The Super Admin's Cost name filter**, with no company picked, keeps
    only the company the saved name belongs to, though another company's
    expense is typed the same.
  - **Saved lists' Used** shows "0 times", with no brackets, for a cost name
    not used yet, and a task title keeps its "N times".
  - **Add cost** checks the name and builds what it sends in two small
    functions in `lib/expenses.ts` (`nameToSend`, `expenseBody`), and the
    list's query in `expensesParams`, so each is tested without a browser.
- **2026-11-30:** §7.25, step 25a, Codex's third review on #460, two
  findings:
  - **A receipt deleted under a new claim.** Withdrawing an expense, or
    changing its receipt, deletes the old file once it's saved; a task cost
    or an expense sent meanwhile with that file could pass its checks, then
    claim it after the withdrawal, and lose the file. Deleting now takes
    the receipt's lock, and deletes only where no cost or expense holds it
    by then; claiming one checks, under that lock, that the file is still
    there. Whichever goes first, the other sees it.
  - **An expense's notification for someone with no Expenses tab.** Whoever
    adds their own expenses and also sees Charged to clients, Custody or
    Employee costs, but neither approves nor pays expenses, had no My costs
    at all: My costs only stood in for the whole page. They now have My
    costs as a tab of its own, last, and an expense's notification opens it.
- **2026-11-30:** §7.25, the small fix for task costs the owner agreed, its
  own PR stacked on #460: a task cost's name typed as a saved Cost name,
  capitals and spaces aside, is linked to it and takes its spelling where
  the company doesn't keep cost names to its list too, as an expense's
  is, so Saved lists counts it and the statement adds it up under it. One
  picked and typed over, typed as no saved name, as a pattern or as an
  archived name stays as typed, with no name, and is never refused with
  the switch off. Costs added before stay as they are. The setting's hint
  says so: "When off, any name can be typed, and one typed as a saved
  name is counted under it."
- **2026-11-30:** §7.25, 25b, paying expenses back, built in three PRs, as
  `DESIGN.md` §5.5 (Expenses, Pay back) says, each stacked on the one
  before so they merge in order:
  - **25b-1, from custody or in cash:** Pay back on an approved expense,
    for whoever holds Pay expenses. From their custody, part or all, up to
    what they hold and the amount, the rest in cash; or all in cash. Paid
    once, only while approved, and as it was seen, so one changed or paid
    meanwhile is refused. Custody here is the running balance, what they
    hold for no task and no client: money held for a task or a client is
    for that one. Offered only where the company uses cash advances and
    they hold some. Recorded on the expense (how, from custody, when, by
    whom) and as a Spent entry on their custody naming the expense.
    Whose it is is told, "Your expense was paid back.", and the audit log
    says how. Paid back this month counts by the day it was paid.
  - **25b-2, on the next payslip:** the third way, where the company has
    Payroll: added to the next month not approved yet as a line of its
    own, Expenses paid back, outside what's taxed, and marked paid once
    that month's payroll is approved.
  - **25b-3, at a contract's end:** one approved and not paid on the
    final settlement, as owed to them; one waiting decided first.
- **2026-11-30:** §7.25, step 25b-1, Codex's review on #462, two findings:
  - **Paid ones from before.** The migration's rule that a paid expense has
    its day and way paid would stop the migration where one was marked
    paid before 25b-1. Before the rule, any such expense takes the day it
    was decided as its day paid, and "in cash" as its way. None can be
    paid in production before 25b-1, so this only keeps the migration safe.
  - **Paid as it was seen, always.** Paying one back without the moment
    Pay back showed it skipped the check that it hadn't changed meanwhile.
    It's now needed: without it, or with one that isn't a time, it's
    refused as changed meanwhile.
- **2026-11-30:** §7.25, step 25b-1, Codex's second pass on #462, two more
  findings:
  - **A code, as every payment asks.** Pay expenses is high-risk, so paying
    one back asks for a recent authenticator code, as giving custody,
    collecting a charge or settling a salary advance does.
  - **What they hold, or that it couldn't be loaded.** Pay back no longer
    takes a failed load of what they hold as holding none, which hid From
    their custody: it says what they hold couldn't be loaded, with Try
    again, and nothing can be paid until it has.
- **2026-11-30:** §7.25, step 25b-1, Codex's third pass on #462, one more
  finding:
  - **Each opening loads afresh.** Pay back stays on the page between
    openings, so closing it and opening the same expense again kept the last
    offer, and a failed load then still let it be paid with that one. Now
    closing forgets the offer, Try again drops it too, and nothing can be paid
    until what they hold has loaded for this opening.
- **2026-11-30:** §7.27, the version label, Decided: the owner picked the
  bottom of the side bar and under the sign-in box. Each production release
  counts up after the dot by itself, recorded the first time it runs.
- **2026-11-30:** §7.27, the owner asked for a switch: "Show What's new" on
  System settings, for all of Nizmo; off, the dialog leaves What's new out
  and keeps the version, its day and code.
- **2026-11-30:** §7.27, from Codex's review on #463: releases recorded at
  the same moment are numbered under one lock, and opening the dialog asks
  again whether What's new is on.
- **2026-11-30:** §7.28, the owner asked for it: costs added to a task at
  once may total 10,000,000, up from 10,000.
- **2026-11-30:** §7.25, step 25b-2, on the next payslip, as built:
  - **Which month:** the payroll month today falls in, by when payroll
    closes, or the one after where that one is approved or paid, as a salary
    advance's first installment is found. Kept on the expense, and Pay back
    says it: "Added to November's payslip as Expenses paid back. Marked paid
    once November's payroll is approved." Offered only where the company has
    Payroll and whose it is still works there.
  - **Until then,** it stays approved, with "On November's payslip" under
    its cost name, and can't be paid back another way: Pay back isn't
    offered for it again.
  - **On the payslip:** one line with the additions, Expenses paid back, for
    all of theirs that month takes: its own and any from a month before.
    After the payroll deductions, so it's never taxed, and after a debt's
    recovery, so it's paid to them in full. Not on the payslip of someone
    left out of the month: the next month takes it.
  - **Approving the month** marks each it took paid, that day, and tells
    whose it is, "Your expense was paid back."; the audit log counts them. An
    approved month shows the line as it was approved.
- **2026-12-01:** §7.25, step 25b-2, Codex's review on #465, one finding:
  - **Added while a month is approved.** Add to the payslip and approving
    payroll take one lock of the company's, so one waits for the other: one
    added just as its month is approved then sees it approved and goes to
    the month after, never to a month already approved without it. And one
    a later month paid, its own having passed it on, keeps the month that
    paid it, so the list names the payslip it was on.
  - **Not for an owner.** Owners aren't on payroll (§7.3), so the payslip
    isn't offered, and is refused, for one who's an owner in the month it
    would be added to: they're paid back from custody or in cash.
- **2026-12-01:** §7.25, step 25b-2, Codex's second pass on #465, one more
  finding:
  - **Not for someone removed.** A removed account isn't on payroll either,
    so the payslip isn't offered, and is refused, for one, as for one whose
    contract has ended: they're paid back from custody or in cash.
- **2026-12-01:** §7.25, step 25b-2, Codex's third pass on #465, one more
  finding:
  - **Left payroll after it was added.** One added to a payslip whose
    owner then left payroll (removed, their contract ended, or made an
    owner for that month) is no longer waiting for a payslip that can pay
    it: Pay back is offered for it again, from custody or in cash, under the
    same lock as approving payroll, and paying it so forgets the payslip's
    month.
- **2026-12-01:** §7.25, step 25b-2, Codex's fourth pass on #465, one more
  finding:
  - **Not salary, at a contract's end.** A final settlement takes what the
    leaving month's paid payslip paid as salary already paid. Expenses paid
    back on it are their own money, not salary, so they're left out of that:
    the settlement never takes a reimbursement back.
- **2026-12-01:** §7.24, a task's check-in as the day's first fingerprint, decided: the owner answered its 7 questions (the last Correct one as the check-out; approving payroll waits for a no-punch day's task check-in to be marked; the task's reviewer marks it; not on a day off, holiday, leave or mission; reviewer only with the automatic check off; everyone; late as usual).
- **2026-12-01:** §7.29, the server's refusals in the page's language, added at the owner's word: the server answers in the page's language, the shared refusals first, then the routes' own sentences.
- **2026-12-01:** §7.24's design and steps written (24a the punch and the day, 24b approving and who's told), from the code as it is; §7.30, the home page with no one signed in, added at the owner's word.
- **2026-12-01:** §7.24: a task check-in also fills the missing end of a day the device has only one end of (the owner: "i want to add the check-out also"), and approving waits on those days too.
- **2026-12-01:** §7.24: every Correct task check-in counts as a fingerprint, with the device's or without them, the day's earliest and latest being its check-in and check-out, overtime included (the owner); approving waits on one still waiting before the day's first punch or after its last.
- **2026-12-02:** §7.31, no connection said, and §7.32, editing an obligation with a permission of its own, added at the owner's word.
- **2026-12-02:** §7.33, obligations reviewed: 11 findings, all to be fixed in four PRs (33a repeats, notices and counts; 33b live updates; 33c the permission split, rejecting with a reason and the rest; 33d comments and history); the next repeat made at the last one's deadline, as a new one; no handing over by its person (the owner).
- **2026-12-02:** §7.34, extending a deadline, for tasks and obligations: its own permission, allowed past the next repeat with a warning, Handed in late, Ask for more time with a permission of its own, a day-before reminder for obligations only, and how often on the employee overview later (the owner); §7.33's rejected rule now asks for days to redo it.
- **2026-12-03:** §7.35, fake locations, saved as proposed: attendance check-in already guarded; task locations weak, to be fixed before §7.24; to discuss later (the owner).
- **2026-12-03:** §7.33's 33a built as: `repeatOfId` linking each repeat to the one it was made from; the overnight run on deadline, not status; who may approve, as expenses' approvers are found; reverting's notice through the service.
- **2026-12-03:** §7.35, the owner's word: coordinates sent by hand fixed in the plan. A task location is marked Correct by itself only with the app's proof (a one-time challenge, Play Integrity or App Attest over it and the coordinates, the registered phone, not mocked); anything else is added Not checked for its reviewer; the server's time and the request's address kept. Built as point 1, before §7.24.
- **2026-12-03:** §7.33, 33a: marking an owner no longer waits on a repeating obligation of theirs; an alternate is picked for each, and its next one is made then for them (the owner's word on #466).
- **2026-12-03:** §7.33, 33a, from Codex on #466: refused for an alternate still to pick, every repeating obligation is listed again, not only the unpicked ones, so the picks already made stay in the dialog and are sent with the rest.
- **2026-12-03:** §7.35 moved to the end of the order, to be reviewed again before it's built (the owner's word): a task check-in stays open from the browser, as the app isn't released for about six months, so the fix wanted is the web's, for coordinates sent as plain data; what leans on the app waits for that review, and §7.24 no longer waits on it.
- **2026-12-03:** §7.24, the owner's word: until §7.35 is built, a task check-in marked Correct by itself still counts as a fingerprint; it isn't held for a reviewer to confirm by hand.
- **2026-12-03:** §7.36 added, to review with the owner: rating optional, a company switch for tasks and one for obligations; the work goes through every step and only the rating is skipped, 0 points until it's rated, the points in the month it was completed, and turning the switch off only for work approved after. §7.37 proposed: a permission to send a task or an obligation back to In progress.
- **2026-12-03:** §7.36, the owner's word: no morning reminder and not counted in Home's waiting with the switch on, a "Not rated yet" filter instead; the people on it told it's completed, not rated yet. What turning the switch on does to work already awaiting rating is still to review. §7.37 decided as proposed.
- **2026-12-03:** §7.38 proposed, with a mockup, to review with the owner: a performance score from the ratings, in the place of points, on an employee's page with tasks and obligations apart, and Home's top 3; an Employee appraisal switch in the company's settings and a View employee appraisal permission. Once approved, before §7.35.
- **2026-12-03:** §7.38, the owner's word: work not rated yet is left out of the appraisal, not counted as 0, until it's rated.
- **2026-12-03:** §7.36, the owner's word: turning the switch on moves work already awaiting rating to Completed, not rated yet. §7.38 decided as recommended; a switch for the Super Admin and owners to show the top 3 to everyone proposed, off to start.
- **2026-12-03:** §7.38 decided: the owner approved the switch to show the top 3 to everyone. "From 8" reads "from 8 rated", the number of rated tasks and obligations counted. The order from 3 December written in §7.8: employee appraisal goes just before §7.35.
- **2026-12-03:** the order, the owner's word: rating optional (§7.36) and back to In progress (§7.37) go after employee appraisal (§7.38), before §7.35.
- **2026-12-03:** §7.29 step 1 built as: `refusalIn` and `requestLocale`; the handler, the step-up answer, the invitation's routes and the three task routes that say a shared refusal themselves; the agents' routes stay in English.
- **2026-12-03:** §7.29 step 2 counted again: about 340 sentences, not 63. Built in one place: the standard handler answers a route's own refusal in the page's language, by the English sentence (or its shape where it carries a date or a name); the routes stay as they are.
- **2026-12-03:** §7.29 step 2: the English stays beside the Arabic, as `english`, for the seven screens that turn a route's sentence into their own words; they read it through `sentenceOf`.
- **2026-12-03:** §7.33's 33b built as: an `obligations` signal from the database, per statement, on the company's channel and each Super Admin's, from triggers on obligations and their people; the list and the page drawn again, the list's new and changed rows tinted (`REALTIME_PLAN.md`, part 7).
- **2026-12-03:** §7.33's 33c split into four PRs; 33c-1 built as: `obligations.move`, Move obligations along, apart from Reassign obligations (`obligations.edit`), given by its migration to every role holding Reassign, at its scope; taking off someone else's files goes with moving along.
- **2026-12-03:** §7.33's 33c-2 built as: rejecting needs a reason, kept on the obligation with when and by whom; before its deadline it goes back to In progress to be done again, past it it stays rejected until §7.34 gives days; its people are told with the reason; approving clears it.
- **2026-12-03:** §7.33's 33c-3 built as: an obligation's notice opens its page; Tasks' and Obligations' sort done by the server over the whole list, In progress first by reading each row's status and last change, the others in the query, the id after.
- **2026-12-04:** §7.33's 33c-4 built as: opening one as its person moves it to In progress once, with an audit log; an update's audit log keeps what changed (status, people, files, the reason), not the request; `GET /api/obligations` names its people in both languages.
- **2026-12-04:** §7.33's 33d split into two PRs, comments and then history; 33d-1 planned: a table of comments, anyone who may open the obligation comments, its writer deletes, its people and whoever assigned it told.
- **2026-12-04:** §7.33's 33d-1, after Codex's review on #474: a Super Admin's comment keeps who wrote it (`authorSuperAdminId`), so they may delete their own; deleting one marks the obligation changed, for the live channel; the field clears after Post only if it still holds what was sent.
- **2026-12-04:** §7.39 added at the owner's word, from the morning check: a daily series that fell behind catches up in the overnight run, up to 31 a night, its people told once; next, before §7.34.
- **2026-12-04:** §7.34's 34a split into three PRs (34a-1 an obligation's extension, 34a-2 a task's, 34a-3 the rejected dialog's days and Handed in late); 34a-1 planned: `extendedTo`, Extend obligations' deadlines given to whoever moves them along, the new date counted from today at the deadline's time of day.
- **2026-12-04:** §7.34's 34a-1, after Codex's review on #477: extending reads the obligation, its people and its status under the obligation's lock, in the same transaction as the write, so one reassigned meanwhile is checked and told as it now is; the dialog's preview counts from the time it was opened, and moves on each minute it stays open, so a page left open overnight shows the date the server saves.
- **2026-12-04:** §7.34's 34a-1, after Codex's review on #477: the Obligations list's deadline sorts order by the date that counts, across the whole list: each matching row's id, deadline and extension are read and ordered, then the page's rows fetched by id, as In progress first is.
- **2026-12-04:** §7.34's 34a-2 planned: `Task.extendedTo`, Extend tasks' deadlines given to whoever edits tasks, `TaskService.extend` under the task's lock with a `TASK_EXTENDED` log line, and the page, the Tasks list and Home reading the date that counts.
- **2026-12-04:** §7.34's 34a-2, while building: the extend dialog is shared by obligations and tasks (`components/ExtendDeadlineDialog.tsx`, the route handed to it as a path builder); Extend deadline sits beside the details card's menu, the two grouped at the end of its head, on the obligation's page too, where #477 had left it spread to the head's middle; Home's Overdue tasks and Due this week go by the date that counts.
- **2026-12-04:** §7.34's 34a-2, after Codex's review on #478: a task's deadline set anew in Edit details is the date that counts, so an extension of the one it replaces goes; the deadline sent back unchanged, with other edits, keeps its extension and is saved though it has passed (the floor applies to a new deadline only); a transfer copy keeps the original's extension, the same work given the same days.
- **2026-12-04:** §7.34's 34a-2, after Codex's note on #478: Home's Overdue tasks lists only tasks still being worked on (Pending or In progress) past the date that counts, as the Tasks list marks them; one handed in, rejected or decided no longer shows there.
- **2026-12-04:** §7.34's 34a-2, after Codex's second review on #478: a deadline set anew clears the extension whatever Edit details read, so one granted after the read and before the write goes too.
- **2026-12-04:** §7.34's 34a-3 planned: days to redo an obligation rejected past its deadline (none keeps it rejected), `handedInAt` on tasks and obligations, Handed in late on both pages and the rating card, and the task's "Lateness detected" line retired; a task rejected is decided, so it gets no days.
- **2026-12-04:** §7.34's 34b split into two PRs (34b-1 an obligation's, with the `DeadlineRequest` table both use; 34b-2 a task's); 34b-1 planned: `obligations.ask_time` (code 107, one's own, no role holds it), asking from the obligation's page, deciding on the Requests page as a kind of its own, approving through Extend deadline's own step; notices name the obligation and the new date, not a count of days.
- **2026-12-04:** §7.34's 34b-1, after Codex's first review on #480: its notices open the Requests page at it; To review reaches a team's request by the obligation's people, as deciding does; the obligation's page reads again when a request changes; deciding or withdrawing one needs the Obligations module; whoever may decide it is told, an extender on the obligation too, never whoever asked.
- **2026-12-04:** §7.34's 34b-1, after Codex's second review on #480: a request for more time's notice opens the Requests page on its tab and status, Mine or To review, Waiting or Done, as a salary advance's does.
- **2026-12-04:** §7.34's 34b-2 planned: `tasks.ask_time` (code 108, one's own, no role holds it), the task's Extend deadline step shared with approving, asking from the task's page, deciding on the Requests page as the same kind, on the same table and routes.
- **2026-12-04:** §7.34's 34c planned: `Obligation.remindedAt`, `ObligationService.remindDue` in the overnight obligations run, its people told once, up to a day before it's due.
- **2026-12-05:** §7.34's 34c, after Codex's first review on #482: the reminder takes the obligation's lock, as editing it does, and reads it again under the lock (its people, status, dates, whether reminded), so one reassigned or extended meanwhile reminds its people as they now are, or isn't reminded.
- **2026-12-05:** The bell wrote a date in a notification's words with Latin digits in Arabic («في 5‏/12‏/2026»), as `toLocaleDateString("ar")` does. It now writes it as the phone's notice does (`lib/services/push.service.ts`), with `ar-EG` and `en-GB`, through one helper in `lib/notice.ts` the two share. Its own small PR, before §7.24.
- **2026-12-05:** §7.24's 24a planned in detail: the `TASK` punch source, `AttendancePunch.taskId` and `Company.taskCheckInsCount`; a location stamped as it's sent while the switch is on; one sync step in the same transaction wherever a task's locations change; task punches left out on a rest day, a holiday, leave or a mission; the switch's card and the punch list's From.
- **2026-12-05:** §7.24's 24a, after Codex's first review on #484: a bulk import takes only a task's title, description and attachments from the request, never its comments (a location stamped to count could otherwise be imported and become a punch); and a punch already there is locked and read again on the day it's stored on, not the day its location reads in the company's time zone now.
- **2026-12-05:** CI's type check gets 4 GB of memory, after it ran out on
  main (#485, merged). Entry added on 23 December.
- **2026-12-06:** Email can be tested away from production: caught locally by
  Mailpit, and from a preview through its own SMTP settings; production
  keeps Gmail (#486, merged). Entry added on 23 December.
- **2026-12-10:** §7.43 added: "Edit clients and pick their accountant" split into Edit clients and a new Pick a client's responsible accountant, granted on the day to every role that edits clients, and the picker shown to whoever holds it, outside the tax position (the owner, after a role with Edit clients but not See the tax position found no picker).
- **2026-12-10:** §7.24's 24b, after reviewing #487 (the owner asked for all four): the notice's time in Arabic digits in Arabic, as its date is; the task's title in quotes in English, as the other task notices write it; a final settlement waits on a task check-in still waiting for its reviewer, as payroll does; and the Payroll page finds those check-ins through an index on a task's comments, only among tasks holding a stamped location, so it doesn't read every task's comments each time it opens.
- **2026-12-10:** §7.31, after reviewing #489 (the owner asked for both): a save stopped offline shows one error, the connection toast, and not the screen's own "Something went wrong" beside it, whichever comes first within two seconds; and the new English words write their apostrophes straight, as the rest of the file does.
- **2026-12-10:** §7.31's follow-up, after Codex's review of #510: a connection toast that comes again takes the new failure's time, so a retried save that fails offline still shows only the connection toast.
- **2026-12-10:** §7.32, after reviewing #490 (the owner asked for all three): the roles database test knows Edit obligations, which its migration gives every role holding Reassign obligations; the edit page's note says "Your edit wasn't saved" with a straight apostrophe, as the rest of the English file does; and an obligation already decided, opened by its edit link or decided while the form was open, says it can't be edited, not that an edit wasn't saved.
- **2026-12-10:** §7.32, after Codex's review of #511: saving an edit checks first whether the obligation has been decided, then whether it changed, so one decided while the form was open says it can't be edited rather than that it changed.
- **2026-12-10:** §7.25's 25b-3, after reviewing #492 (the owner asked for the fix): the database test of ending a contract without Payroll expects the preview's count of expenses still waiting, which #492 added to it.
- **2026-12-10:** §7.25's Expenses statement, after reviewing #493 (the owner asked for all of it): its scope reads "The company's expenses, every status" or "Their team's expenses and their own, every status", without a middle dot, in English and Arabic; rejected expenses are listed but left out of every total and every charge count, with a line under the total saying so, and a cost name whose expenses were all rejected is only in its own list, not the totals table, on the page and in the Excel file; the button reads Print, as on the client's statement; and the page was captured in English and Arabic, on a computer and a phone, for the owner to approve as its design.
- **2026-12-10:** §7.38, after reviewing #494 (the owner asked for all of it, and for the team leader to be included): the roles database test knows employee appraisal's migration and its grant at the wider of Rate tasks and Rate obligations; the permission list stays at version 26 with #511's 25 before it; a team's holder of View employee appraisal is ranked with their team in Home's top 3 (the owner, 10 December); this month's "not rated yet" counts work by the day it was handed in, or by its last change where it never was; the Performance card picks This month or All time with radio buttons; and points are counted in their right form in English and Arabic ("1 point", «٣ نقاط»).
- **2026-12-10:** §7.36, after reviewing #495 (the owner asked for the fixes): it keeps #514's appraisal rules, a team's holder ranked with their team, and counts this month's "not rated yet" by the day work was completed without a rating, the date #495 records, in place of the hand-in day; the roles database test knows optional ratings' migration; and the English notices put the work's title in quotes, as the other task notices do.
- **2026-12-10:** §7.27, at the owner's question: What's new had no entry after 30 November, though every change people can see adds one with itself. The missing entries, 1 to 10 December, are added, and each PR's review now checks for its entry.
- **2026-12-10:** The owner: the note handed in with a task's work may be up to 10,000 characters, up from 500, on the form and on the server. Obligations have no hand-in note, so nothing changes there.
- **2026-12-10:** §7.37, after reviewing #496 (the owner asked for the fixes): the English notice quotes the work's title, "{title}" was sent back to In progress, as the other task notices do, and What's new has its entry.
- **2026-12-10:** §7.40, after reviewing #497 (the owner asked for the fixes): the first card reads "Still to be paid back", as the Expenses cards say "pay back"; the second reads "Recorded this month", without repeating the tab's name; What's new has its entry.
- **2026-12-10:** §7.44 decided: What's new in two versions, one for everyone without anything about companies or how Nizmo keeps them apart, one for the Super Admin with PR numbers and technical detail, always shown to the Super Admin and sent only to them.
- **2026-12-10:** §7.41, after reviewing #498 (the owner set the rule with five worked months): the change saved last wins from its date on, replacing the change on that date and every later one, refused if any day from that date is in an approved or paid payroll month; the form names what it replaces, and the audit entry keeps the replaced rules.
- **2026-12-10:** §7.42, after reviewing #499 (the owner asked): a negative custody balance at a contract's end is paid by the final settlement as its own line and recorded as a custody settlement; #499's English apostrophe straightened, and What's new has its entries.
- **2026-12-10:** §7.42, the owner: custody for a specific task or client is a company setting of its own, off for every company to start; it can't be switched off while anyone holds money for a task or a client.
- **2026-12-10:** §7.42, Codex on #523: the Super Admin's own settings page reads custody for a task or a client and how much is held for one too, and Give custody drops a task or client picked before the setting went off.
- **2026-12-11:** §7.42, after reviewing #500 (the owner asked): #500 joins today's main, keeping #518's Return to In progress with #500's rule on top (a task with a cost paid back on its own, or queued for a payslip, isn't sent back); My costs' still-to-be-paid-back total leaves out a cost paid back on its own; What's new has its entries.
- **2026-12-11:** §7.42, Codex on #524: a cost paid back on its own that finishes work whose rating is optional completes it unrated, as paying the task does; and a cost reserved for a final settlement counts as recorded, so the rest of that share stays payable.
- **2026-12-11:** §7.42, Codex on #524 again: a person's cost history shows only what is left of a share once some of its costs are paid back on their own, and paying the run that carried a final settlement closes the task shares whose costs it paid back, as a payslip does.
- **2026-12-11:** §7.42, the owner asked: a final settlement whose last working day is a month's last day settles that month. The month was taken from the instant after the last working day, so such an ending settled the month after: nothing earned, and no debt recovered (recovery is capped at the net). The settlement preview, the settlement service and the employment service now read the last working day's month.
- **2026-12-11:** §7.42, after reviewing #501 (the owner asked): #501 joins today's main. Company.reimbursementMethods is read as cash, custody or payslip only, as the column's type also allows a final settlement's (#522); and What's new has its lines.
- **2026-12-11:** §7.45 added, after reviewing #502 (the owner asked): record expiry on Home, as #502 built it; the relative expiry goes under the date instead of after " · ", the two new Records filters are named "Reminder due" and "Expired, active clients only", and both What's new lists get their entries.
- **2026-12-11:** §7.46 added, after reviewing #503 (the owner asked): client expenses as #503 built them, with Record client expenses and Approve client expenses as permissions of their own, given by their migration to whoever could do each before; the correction history says "changed from … to …" instead of "→"; both What's new lists get their entries.
- **2026-12-11:** §7.46, Codex on #528: Costs shows in the side bar for whoever holds only Record or Approve client expenses, as the page already lets them in.
- **2026-12-11:** §7.47 added, after reviewing #504 (the owner asked): bonuses and deductions in days or a fixed EGP amount, as #504 built them; the amount type as radio buttons; every notice's numbers in Arabic digits in Arabic; both What's new lists. A final settlement taking the month's bonuses and deductions follows in its own PR.
- **2026-12-11:** §7.48 added (the owner asked, under #504): a final settlement takes the leaving month's bonuses and deductions, in days or EGP, as its payslip would, set against what that payslip paid; each is a line on End contract, the statement and its email, and ending is refused if they changed meanwhile.
- **2026-12-11:** §7.48 after Codex's review of #530: what the month's paid payslip already carried as a debt is given back, as far as the month's deductions made it, so it isn't owed twice; an owner's month ignores its adjustments when ending too; every adjustment, a task penalty or a day off taken from salary included, takes the month's payroll lock, so none slips past a settlement.
- **2026-12-11:** §7.49 added, after reviewing #505 (the owner asked): month and year shortcuts in the shared date picker, as #505 built them; its fixed sizes moved into tokens, both What's new lists, and the date picker added to the mockup review list.
- **2026-12-11:** §7.49 after Codex's review of #531: the arrow, Home, End and Page keys on a calendar's days stop at its first and last allowed day too, as its month arrows do; a key that would leave them does nothing.
- **2026-12-11:** §7.49 after Codex's second review of #531: where the first allowed day falls mid-month, Tab enters that month's days on it rather than on the 1st, so the arrows can move on from it.
- **2026-12-11:** §7.50 added (the owner decided, reviewing #506): task requests take the place of General requests, which are closed to new ones; Create task requests goes to every role and Approve task requests to the built-in Admin role only.
- **2026-12-11:** §7.50 after Codex's review of #532: the Super Admin's task request list follows the company picked in the header, as Requests does. The table's migration keeps #506's name (20270309000000_task_requests): renamed, it ran again on the preview database, which already had it, and Prisma applies a pending migration dated before applied ones as it is.
- **2026-12-11:** §7.51 added (the owner decided, reviewing #507, mockup approved): cash accounts custody is paid from, a giver's own custody as a source, and Hold custody, which every role gets when it ships; the cash account permissions go to the built-in Admin role only.
- **2026-12-11:** §7.43 built: Pick a client's responsible accountant (`clients.pick_accountant`, code 120) apart from Edit clients; its migration gives it to every role and template holding Edit clients, at its scope. The picker shows on a card of its own to whoever picks without seeing the tax position. And §7.51: a task transfer that passes custody on doesn't check Hold custody, only giving custody does (the owner's call, 11 Dec).
- 11 Dec 2026, PR 534 (§7.43), Codex's review: the Accountant card takes the client's archived state from the page, so restoring the client brings the picker back at once, and a card that doesn't load says so with Try again instead of disappearing.
- 11 Dec 2026, the mockup review after the plan (§7.38): employee appraisal brought into line with the approved mockup (GoytEyJbshQM4v8nuXmvoy), which Codex hadn't seen. An employee's page shows Overall, Tasks and Obligations as tiles with bars, unrated work as a badge on its own tile, what the score means, and recent work out of ten with work not rated yet among it. Home's top 3 are numbered, link to Employees sorted by performance, and say only people with at least 3 rated this month are ranked. The owner also approved the Expenses statement (25c, #493) from screenshots on 11 Dec, so it's off the mockup list.
- 12 Dec 2026, the mockup review after the plan: the owner approved the canvas KwRyaaZ6ZfZ7yeWRRX5TAf (Client expenses with issuing a statement, Task requests, paying back employee costs with the Cost reimbursement methods card, and the No connection bar with the lighter colours), and asked that Client expenses stay on the Costs page, with the mockup's cards and status filter added there. The built screens are brought into line one area per PR, paying back costs first: each person's line and each cost without " · ", a line under each way to pay saying what it does, custody after paying back in a note that says when it goes below zero, and the button naming how many costs and how much.

- **2026-12-12:** §7.37 approved for tasks and obligations in Pending confirmation: return with a reason, and with a new future deadline when the current one has arrived or passed.
- **2026-12-14:** §7.54 decided (the owner, on a call): backups move to an encrypted Drive mirror that downloads only changed files, with daily changes kept 7 days, the newest 4 weekly, 3 monthly and 3 manual full copies made inside Drive, and a restore that rebuilds the bucket for the chosen date. The backup workflow is disabled until the Supabase quota resets on 22 December.
- **2026-12-14:** §7.52 follow-up after reviewing #538 (the owner asked, on a call): a transfer by one of a task's people records only their hand-in, and the task waits for the others; Edit task comes back to the header while a resubmission round is open.
- **2026-12-14:** §7.52 and §7.53 screens built to the owner's approved mockup (the owner said go on the timeline): Submission progress gets its count beside the title, a bar, each person's note and the reason and day a resubmission was asked (kept on the resubmission event as askedAt and reason); Request resubmission says when each person submitted, lists those already asked, ticked and fixed, names who is asked on its button and under the reason, and says when the deadline has passed; a task or obligation shared by several people asks each for Hand in your part; an opened nested task sits on the page colour with its cards flat. The nested tasks page and the Tasks list keep today's outline, as the owner asked.
- **2026-12-14:** §7.31 No connection bar replaced by a badge in the top bar, as the owner asked and approved: light red offline, green for 3 seconds when back, an icon in each state, and buttons that need the internet greyed out offline.
- **2026-12-14:** the mockup review after the plan, second area of canvas KwRyaaZ6ZfZ7yeWRRX5TAf (approved 12 Dec, the owner confirmed on a call 14 Dec): Client expenses on the Costs page get the mockup's three totals (pending approval; posted, not on a statement yet; on statements issued this year), a status filter, Approve client charge on each pending row, the newest correction and its reason under what it was for, a link to the issued statement by its number, and no " · " in the approve and correct dialog. Issuing stays on the client's statement page, with its charges, as built.
- **2026-12-14:** §7.50 built to the approved mockup: the Task requests list filtered by state with counts, cards with who asked, when, the client and the money, the review page's layout, the asker's own requests under the form, and closing an approved request as Not created with a reason.
- **2026-12-14:** §7.50 follow-up (the owner asked, on a call): Fees and Expected cost start empty in Create task and in the task request form, the asker's and the reviewer's, with 0 only as a grey placeholder, so a number is typed without clearing a 0. A request keeps an empty amount empty while it waits and if it's rejected; a real 0 is written when it's approved, and when a task is created with the box left empty. Editing a task still doesn't change either amount.
- **2026-12-14:** §7.56 decided (the owner asked on the timeline): Rate later goes from the rating card, so work left unrated stays Awaiting rating until it's rated. Reminders already asked for are still sent once; the Rating optional setting is unchanged.
- **2026-12-14:** §7.57 built to the approved mockup: Exclude rating on each person on the rating card, kept as 0 of 0 with no reason, left out of their performance, with Undo exclusion before saving.
- **2026-12-14:** §7.58 built to the approved mockup: every code in six boxes, sent by itself once the sixth digit is in, the button kept, with small motion; a new password's code waits for its button.
- **2026-12-15:** §7.60, password rules and the first sign-in, built on the owner's approval: the rules wherever a person chooses their own password, the list under it, the email before the password at the first sign-in, Change password in Security settings, and everyone asked once.
- **2026-12-17:** §7.61 and §7.62 added (the owner decided both on a call, with their plans and mockups): recurring client fees, with Approve recurring fees (`client_fees.approve`, code 121), and renewing an expired record through a task request linked to it, with any task request approved at once when its sender may approve it.
- **2026-12-17:** Merged, in this order, the work of 14 and 15 December
  above: the hand-in and nested task screens (§7.52, §7.53, #546), no Rate
  later (§7.56, #548), empty amounts at the start (§7.50, #549), Exclude
  rating (§7.57, #550), Requests and Task requests in the side bar (§7.55,
  #547), codes in six boxes (§7.58, #551), and Roles and access out of the
  app with the side bar's foot (§7.59, #552). Entry added on 23 December.
- **2026-12-17:** Merged, in this order: notices that open the task itself
  (#553), the Task requests button off the Requests page (#555), the plan of
  §7.61 and §7.62 (#556), recurring client fees (§7.61, #557), Close on the
  corrections history (#559), typing a page number in the pager (#560),
  renewing an expired record, with task requests approved at once (§7.62,
  #558), and moving a task in place, part 1 (§7.63, #561). §7.64 has the
  small ones. Entry added on 23 December.
- **2026-12-18:** Merged, in this order: password rules and the first sign-in
  (§7.60, #554), moving a task in place, parts 2 and 3 (§7.63, #562, #563),
  paid task costs kept on Employee costs (#564), Client expenses' filter bar
  (#565), and a search box in the filters with many options (#566), all
  three in §7.64. Entry added on 23 December.
- **2026-12-19:** Client portal round 2's plan and handoff merged (§7.65,
  #567). Entry added on 23 December.
- **2026-12-20:** Client portal round 2, steps 1 and 2 merged: statements
  (#574) and notifications (#575). Entry added on 23 December.
- **2026-12-22:** Client portal round 2, steps 3 to 6 merged: documents
  (#576), seeing the portal as the client does (#577), two-factor for the
  clients' people (#578) and a mobile number for every employee (#579), so
  the round is done (§7.65). Entry added on 23 December.
- **2026-12-22:** Trusted browsers end with the password (the owner's word, "Start the fix"): a member of staff or a Super Admin who changes or resets their password, has it set or reset by someone else, or turns two-factor off, no longer keeps any browser trusted for two-factor, as client accounts already didn't (PR 578). They're asked for a code at their next sign-in and can trust the browser again.
- **2026-12-22:** Trusting a browser needs a code just taken (the owner's word, "Fix the trust gap"): the server trusted the browser of any member of staff or Super Admin signed in, whenever it was asked, and only the sign-in page asked for a code first. It now needs a two-factor code taken at that sign-in within the last two minutes, as client accounts' does (PR 581).
- **2026-12-22:** Staff screens tidied (the owner's word, "start both PRs and show me the mockups and add the enhancements", on the review of the screens Codex built): Client expenses, Cash accounts, Expenses, task requests, nested tasks and task costs, with three enhancements: the Costs tabs keep each name on one line on phones, the Expenses list's row buttons are outlined, and a nested task opens with only the task being worked on (PR 582). The client portal and the staff client page follow in their own PR. Two layouts wait for the owner on their mockups: Client expenses' columns and "…" menu, and Cash accounts as a table with a page for each account.
- **2026-12-22:** The client portal tidied (the owner's word, "start both PRs and show me the mockups and add the enhancements", on the same review): the client's name in the page's language across the portal and in the staff preview's note; a document's or a section's title on the page's own side whatever language it's in; "3 statements" in place of a bare 3, on the staff card too; "No records yet" in a shared section with none; a statement's period on one line, with the staff table's issuer and approval date under their neighbours so it fits; a way back from Security settings, and whose they are; the code's boxes under their label's start in Arabic, without the dashed frame of a code to copy; the bell's count grown away from the bell; the line over the client's people says what they now see. Ranges of days are written with plain spaces, since the server and the browser spaced the dash differently and the English statements page was drawn twice.
- **2026-12-22:** Client expenses and Cash accounts built to their mockups (the owner's word, "i approve the mockups", canvas QZxLAmwuEBuvi8VcVpQSZ6). Client expenses: five columns, the client and who recorded it under the cost name, the expense and the fee under the total, Approve on the row and the rest in its menu. Cash accounts (§7.48): a table of name, balance and last movement; each account on its own page, with its balance, Add funds, Adjust balance, Roles with access, and a table of its movements with the balance after each and the day, no longer the time.
- **2026-12-23:** At the owner's word, this log caught up with what was merged
  from 22 November and wasn't here, each entry at its own date, with §7.63
  to §7.65 (dates are Cairo's). The headings of 57 older parts of §7 said
  Decided, Approved or Open though merged; each was checked against its PRs
  and now says Done with them. §7.66 added: delete, the audit log, rollback
  and the client page, a plan waiting for the owner's review, nothing built.
- **2026-12-23:** §7.66 confirmed: the owner reviewed the plan part by part
  and confirmed all of it, building to start. PR 1 of its ten (#586):
  deleting an account for good is the Super Admin's alone, as
  `ROLES_PLAN.md` §3.2 has it, with its tests. The ordinary delete keeps its
  permission. No migration.
- **2026-12-23:** #586 merged, on the owner's word. PR 2 of §7.66's ten
  (#587): every list on a client's own page comes five to a page. Tax
  claims have the pager in place of Show all claims; the people who sign in,
  the sections and the issued statements, which had no pages, have them. The
  lists' own pages keep 20. No migration and no new permission.
- **2026-12-23:** #587 merged, on the owner's word. PR 3 of §7.66's ten
  (#588): Withdraw becomes Delete, and a client expense and a recurring fee
  can be deleted before approval too. One's own needs no permission; someone
  else's needs Delete expenses and fees before approval
  (`costs.delete_waiting`, code 126, company-wide, catalogue v36), given to
  no role. Its holder sees what waits on Expenses, Client expenses and
  Recurring fees, and nothing decided of anyone else's. Nobody deletes one
  that's decided, or a fee that has added a charge. The audit log keeps the
  amount, the name, the details, the date and whose it was; the receipt goes
  with it. No migration.
- **2026-12-23:** §7.67 added and built (#589): every list keeps its page,
  search and filters in the page's address, and a page's back link returns
  to the list as it was left. No migration and no new permission.
- **2026-12-23:** #589 merged, on the owner's word. §7.68 added and built
  (#590), at the owner's word: leave taken out of salary is deducted in the
  months its days fall in, and the payslip lines Nizmo names itself are in
  the page's language, leave with its days in place of its request's id. No
  migration.
- **2026-12-23:** #590 merged, on the owner's word. §7.69 added and built
  (#591), at the owner's word: lifting a suspension asks whether its days are
  deducted from the salary or paid, and payroll follows it. A day that's also
  leave taken out of salary comes out once. No migration.
- **2026-12-23:** #591 merged, on the owner's word. §7.70 added and built
  (#592), at the owner's word: a contract that ends during leave taken out of
  salary no longer has the days after the last working day deducted, in the
  settlement or in a later month. No migration.
- **2026-12-23:** #592 merged, on the owner's word. §7.71 added and built
  (#593), at the owner's word: suspended days are decided on the Payroll page,
  for that month only, and a month isn't approved until they are. No migration.
- **2026-12-23:** #593 merged, on the owner's word, and #588 before it. §7.66's
  PR 4 built (#594): every audit log entry names the company it's about, so
  the company filter finds a Super Admin's acts too, and can keep the values
  before and after. One migration, five empty columns, which waits for the
  owner's own yes.
- **2026-12-23:** #594 merged, on the owner's word, with its yes to the
  database change. §7.66's PR 5 built (#595): the audit log's entries for
  money, contracts and requests that had none, or left out what changed. No
  migration.
- **2026-12-23:** #595 merged, on the owner's word. §7.66's PR 6 built (#596):
  the audit log's entries for every act that still had none, one for each act
  where some wrote two, and a test that stops a new act without one. No
  migration.
- **2026-12-23:** #596 merged, on the owner's word. §7.66's PR 7 built (#597):
  Roll back on the audit log's own entries, for approving and rejecting an
  expense and approving a client expense. No migration.
- **2026-12-23:** #597 merged, on the owner's word. §7.66's PR 8 built (#598):
  Roll back on collection, a client's statements, reviews and ratings, bonuses
  and deductions, and punches, in the audit log. No migration.
- **2026-12-23:** The owner chose to wait for Codex's last review of #598, and
  to build the rest meanwhile with nothing merged. §7.66's PR 9 built (#599),
  on top of #598: Roll back on an expense or a task's cost paid, custody given,
  returned, corrected, settled or moved, and a cash account added to or
  adjusted. No migration.
- **2026-12-23:** §7.66's PR 10 built (#600), its last, on top of #599: Roll
  back on leave decided or re-evaluated, a salary advance decided or changed,
  a debt written off, a task transferred, and a salary or a company's
  settings changed. No migration.
- **2026-12-24:** §7.72 added, and its PR 1 built (#601), at the owner's word:
  performance over a period picked on Home, the Employees page and a person's
  page, and the Employees page opens as the leaderboard. No migration. Its
  PR 2, removing Reset points, is next.
- **2026-12-24:** §7.72's PR 2 built (#603), at the owner's word: Reset points
  and its permission are gone. One migration takes the permission off every
  role and template, which waits for the owner's own yes.
- **2026-12-24:** §7.73 added: a weekly and a monthly report for a company's
  owners, decided with the owner part by part. Its PR 1 built (#602): an Overdue
  filter on Tasks and Obligations. No migration.
- **2026-12-24:** §7.73's PR 2 built (#604): which day a company report goes
  out, who gets it, each person's copy and the two switches. One migration,
  which only adds, waiting with the merge for the owner's own yes.
- **2026-12-24:** §7.74 added, and its PR 1 built (#605), at the owner's word:
  Home in one order, what needs a decision and what's overdue first. No
  migration.
- **2026-12-24:** §7.74's PR 2 built (#608): one's own work on Home, for
  employees and Team Leaders, and the Super Admin's Home. No migration.
- **2026-12-24:** §7.73's PR 3 built (#610): the week's report behind a button
  on Home, and the company's switch for it. No migration of its own; it's on
  top of #604's.
- **2026-12-24:** §7.73's PR 4 built (#614): the week's report by email, each
  person's switch for it, the daily job and the red dot. No migration of its
  own.
- **2026-12-24:** §7.73's PR 5 built (#616): the month's report, in the dialog
  and by email, and the lists' filter by when work was completed or an expense
  approved. No migration of its own.
- **2026-12-24:** §7.73's PR 6 built (#617): the report's notice in the bell
  and on people's devices. No migration of its own.
- **2026-12-24:** §7.74's PR 3 built (#613): one's own punch today, and
  attendance today, on Home. No migration.
- **2026-12-24:** §7.74's PR 4 built (#615): what each role's Home shows, picked
  in its permissions. Its migration gives the roles there are theirs, and waits
  for the owner's own yes.
- **2026-12-24:** §7.75 asked for and built (#606): the icon and name on a
  phone's home screen, on iPhone and Android. No migration.
- **2026-12-24:** §7.76 decided and begun: notifications on people's devices.
  Its PR 1 built (#607): the tables, the company's switch, which notices
  reach a device, their lock screen texts, and when each goes. One migration,
  additions only, which needs the owner's own yes.
- **2026-12-24:** §7.76's PR 2 built (#609): sending to browsers, and its
  card on System health. No migration.
- **2026-12-24:** §7.76's PR 3 built (#611): turning them on, each person's
  settings and the company's switch. No migration.
- **2026-12-24:** §7.76's PR 4 built (#612): the same for clients, in the
  portal. No migration.
- **2026-12-24:** §7.77 added, on the owner's word, and its PR 1 built (#618):
  every uploaded file opens from Nizmo's own address, for whoever may see what
  carries it. No migration.
- **2026-12-24:** §7.77's PR 2 built (#619): a photo or a PDF opens in a window
  inside Nizmo, and a file shows its type in place of its extension. No
  migration.
- **2026-12-24:** §7.77's PR 3 built (#620): photos made smaller in the browser
  before they're uploaded, and Take a photo on phones and tablets. No
  migration.
- **2026-12-24:** §7.77's PR 4 built (#621): scanned PDFs made smaller in the
  browser before they're uploaded. No migration.
- **2026-12-24:** §7.77's PR 5 built (#622): a trial of making the files already
  stored smaller, and doing it, on System health. No migration.
- **2026-12-26:** #598 merged, on the owner's word, after a clean Codex review
  of its last fixes. #599 is next, then #600.
- **2026-12-26:** #599 merged, on the owner's word, with the two problems Codex
  found fixed: a payment from custody isn't rolled back while custody is off,
  and a rated task's waits for its rating to be rolled back first. #600 is
  next, the plan's last.
- **2026-12-26:** #600 merged, on the owner's word, so §7.66 is done, all ten
  of its PRs. Codex's findings on it were fixed first: a transfer rolled back
  returns only the custody it passed on, and is closed once whoever it went to
  has done anything on the task; settings aren't put back against a rule saving
  them asks for; and leave isn't put back on a balance renewed for a new year.
- **2026-12-26:** §7.72's PR 1 (#601) merged, on the owner's word, after a
  clean Codex review. Its PR 2 (#603) is next, with its migration.
- **2026-12-26:** §7.73's PR 1 (#602) merged, on the owner's word, after a
  clean Codex review.
- **2026-12-26:** §7.72's PR 2 (#603) merged with its migration, on the owner's
  word, after a clean Codex review, so §7.72 is done. §7.73's PR 2 (#604) is
  next, with its own.
- **2026-12-26:** §7.73's PR 2 (#604) merged with its migration, on the owner's
  word, after a clean Codex review. §7.74's PR 1 (#605) is next, with none.
- **2026-12-26:** §7.74's PR 1 (#605) merged, on the owner's word, with the one
  problem Codex found fixed: Employee requests counts what someone may decide,
  not what they only see. PR 2 (#608) is next.
- **2026-12-26:** §7.74's PR 2 (#608) merged, on the owner's word, with the three
  problems Codex found fixed. §7.73's PR 3 (#610) is next, with no migration.
- **2026-12-26:** Client records expiring soon are those within 30 days, on Home
  and in the company reports alike (§7.73), where Home went by each record's own
  reminder days (§7.45), and the Records page's filter has Archived clients. The
  owner's choices, with #610.
- **2026-12-26:** §7.73's PR 3 (#610) merged, on the owner's word, with no
  migration. §7.74's PR 3 (#613) is next, with none.
- **2026-12-26:** §7.74's PR 3 (#613) merged, on the owner's word, with no
  migration. Its PR 4 (#615), the last, is next, with one.
- **2026-12-26:** §7.74's PR 4 (#615) merged with its migration, on the owner's
  word, so §7.74 is done. §7.73's PR 4 (#614) is next, with none.
- **2026-12-26:** §7.73's PR 4 (#614) merged, on the owner's word, after a clean
  Codex review, with no migration. Its PR 5 (#616) is next, with none.
- **2026-12-26:** §7.73's PR 5 (#616) merged, on the owner's word, with no
  migration. §7.75 (#606) is next, with none.
- **2026-12-26:** §7.75 (#606) merged, on the owner's word, after a clean Codex
  review, so it's done. §7.76's PR 1 (#607) is next, with its migration.
- **2026-12-26:** §7.76's PR 1 (#607) merged with its migration, on the owner's
  word, with the two problems Codex found fixed: quiet hours that end inside
  the hour the clocks skip, and a notice too late to send brought back by a
  newer one. Its PR 2 (#609) is next, with no migration.
- **2026-12-26:** §7.76's PR 2 (#609) merged, on the owner's word, with the
  three problems Codex found fixed: browsers' notices filling the check-in
  app's batch, one sent twice by two runs at the same moment, and the same
  people kept last where a service doesn't answer. Its PR 3 (#611) is next.
- **2026-12-26:** §7.76's PR 3 (#611) merged, on the owner's word, with the one
  problem Codex found fixed: settings that didn't list what waits for whoever
  assigns roles, nor for whoever creates tasks. Its last, PR 4 (#612), is next.
- **2026-12-26:** §7.76's PR 4 (#612) merged, on the owner's word, after a clean
  Codex review. The keys are in Vercel, and the test notification reached an
  iPhone and a Windows laptop. PR 5 (#629) follows from it: the news as the
  title. No migration.
- **2026-12-26:** §7.76's PR 5 (#629) merged, on the owner's word, so §7.76 is
  done.
- **2026-12-26:** A fix to §7.74 (#630), reported by the owner: Home's Task
  requests number opened its page with no filter on, and so did recurring
  fees'. Each now opens on exactly what it counts, by a filter that shows and
  clears.
- **2026-12-26:** #630 merged, on the owner's word. §7.73's PR 6 (#617), its
  last, is next, with no migration.
- **2026-12-26:** §7.73's PR 6 (#617) merged, on the owner's word, so §7.73 is
  done. §7.77's PR 1 (#618) is next, with no migration.
- **2026-12-26:** §7.77's PR 1 (#618) merged, on the owner's word, with the one
  problem Codex found fixed: the client's area didn't show the company's logo
  while someone set up their two-step code. Its PR 2 (#619) is next, with no
  migration.
- **2026-12-26:** The `app-assets` bucket is private since 22:54 Cairo time, on
  the owner's word (§7.77), after they opened a task's attachment, a receipt
  and a client record's file on the live site. No file was moved or changed. A
  file opens through Nizmo alone.
- **2026-12-26:** §7.77's PR 2 (#619) merged, on the owner's word, with the two
  problems Codex found fixed: a client's PDF receipt would have been downloaded
  rather than opened, and Tab didn't reach the PDF viewer. PR 3 (#620) is next,
  with no migration.
- **2026-12-26:** A photo picked in Nizmo can be up to 10 MB, not the 15 #620
  first had: the owner's choice (§7.77). It's made smaller before it's sent, and
  what's sent is still at most 4 MB.
- **2026-12-27:** §7.77's PR 3 (#620) merged, on the owner's word, with the two
  problems Codex found fixed: a photo a form refused was still made smaller and
  held up the ones after it, and some moving PNGs would have stopped moving. PR
  4 (#621) is next, with no migration.
- **2026-12-27:** §7.77's PR 4 (#621) merged, on the owner's word, with the one
  problem Codex found fixed: a page's photo whose colours the PDF gives by a
  profile would have changed its colours. PR 5 (#622), the last, is next, with
  no migration.
- **2026-12-27:** §7.77's PR 5 (#622) merged, on the owner's word; Codex found
  no problem. The check-in app was built for both phones, with the camera's
  button. The owner then asked for PDFs and downloads inside the app, built as
  PR 6 (#631), with no migration.
- **2026-12-27:** §7.76's PR 6 (#632) takes back its PR 5 (#629), on the owner's
  word: on their iPhone the news was cut short as a title. The title is now the
  person's company's name, or Nizmo for a Super Admin, with the news whole
  below. No migration.
- **2026-12-27:** §7.78 added, on the owner's word, and built (#633): permission
  hours, missions and missing punches tell whoever decides them. No migration.
- **2026-12-27:** §7.77's PR 6 (#631) merged, on the owner's word; Codex found no
  problem. The check-in app was built again for both phones. The owner's trial
  of the stored files (PR 5) found most PDFs would stay as they are, without
  saying why, so PR 7 (#634) counts the reasons on some of them, with no
  migration.
- **2026-12-27:** §7.76's PR 6 (#632) and §7.78 (#633) merged.
- **2026-12-25:** §7.79's PR 1 built on #615: a client's tax number, and the
  office's tax server added and connected on the Client portal tab. Its three
  migrations only add, and wait for the owner's own yes.
- **2026-12-25:** §7.79's PR 2 built on #623: claims come from the office's tax
  server where a company chooses it, with the clients not matched, the last
  run's problems and an alert when the tax portal refuses a password.
- **2026-12-25:** §7.79's PR 3 started on #624, with the owner's yes to
  installing `playwright-core` and its build tools in `tax-agent/`: Nizmo's own
  tax agent for the office's server, then the setup steps page. Tested against
  a made-up tax portal; the first real client is read with the owner after the
  merge.
- **2026-12-25:** §7.79, found by the Tax agent workflow on a real Windows:
  Microsoft Edge refuses to open for Local System (it closes with 1002,
  whatever its settings), so the service would have read nothing. The service
  runs under an account of its own instead, `NT SERVICE\NizmoTaxAgent`, which
  Windows makes with it: Edge opens there with its sandbox on, and it has none
  of an administrator's rights. `data` and `logs` are open only to
  administrators, Windows itself and that account.
- **2026-12-25:** §7.79's PR 4 built on #625: the Tax Authority's letters,
  alerts and bell notifications on a client's page, for staff, with one
  notification a client a run. Its migration only adds, and waits for the
  owner's own yes. Clients see nothing of it until PR 5.
- **2026-12-26:** §7.79's PR 5, the last, built on #626: what's shown from
  the Tax Authority in the client's portal, Show to client and Hide from
  client for staff, and the settings' Notifications tab, which the company's
  owner changes, or its Admins while it has none. Its migration only adds,
  and waits for the owner's own yes. A first real client is still to be
  tried once the server's program is merged.
- **2026-12-27:** §7.79's PR 1 (#623) brought up to date with main, now that
  #615 is merged, for Codex to review. It was §7.75 until main took that number.
- **2026-12-27:** §7.79's PR 2 (#624) brought up to date with main. Two things
  put right before its review: a phone's lock screen says the tax server is
  quiet, not a fingerprint terminal; and a server revoked while one of its
  requests is being saved keeps nothing of it, so no password alert is left
  that no one can clear.
- **2026-12-27:** Codex's first review of §7.79's PR 2 (#624) found three
  things, all put right. A refused password is told to the Super Admin, naming
  the company, where the company doesn't set its server up, instead of to its
  Admins, who can't open the server there. What was wrong with a section still
  stands where the next request leaves that section out. And a client archived,
  or given another number, while a run's end is being saved isn't left with an
  alert that no one can clear.
- **2026-12-27:** Codex's second review of §7.79's PR 2 (#624): the Super
  Admin's red alerts about a deleted company's tax server or client would have
  stayed for good. The daily check now clears them, and those of a banned
  company, as it does for fingerprint terminals.
- **2026-12-27:** Codex's third review of §7.79's PR 2 (#624): a server that
  called at the very moment the daily check was telling of its silence kept
  its red alert until its next call. Its call now looks again once it's saved.
  Pairing it again ends the alert too, instead of waiting for its first run.
- **2026-12-27:** Codex's fourth review of §7.79's PR 2 (#624): the bookmark
  chosen while the daily check was running could still leave an alert that the
  server is quiet. The check now holds the company and its server, and decides
  from both as they are then, which ends this kind of leftover altogether.
- **2026-12-27:** §7.79's PR 3 (#625) brought up to date with main. The program
  now stops, and says to pair again, where its server is revoked in the middle
  of a run, rather than naming the client it was sending as not read.
- **2026-12-27:** Codex's first review of §7.79's PR 3 (#625): a client with
  more than Nizmo takes in one request goes in several, and one list too long
  by itself keeps its newest lines (claims are never cut: they're named and
  the old figures stay); a bell the portal sends in parts is read to its end,
  or isn't read; a password is kept exactly, spaces at its ends included.
- **2026-12-27:** §7.79, PR 3, Codex's second round: a run whose clients failed
  in their thousands names them 500 at a time, and the run ends with the last;
  the body limit has a file of its own, so the agent builds without the database.
- **2026-12-27:** §7.79, PR 3, the owner's choice after Codex's finding: spaces
  at the start and end of a tax password are left out, from the Excel file and
  as it's typed, as they come from a copy and paste. Spaces inside it stay.
- **2026-12-27:** §7.79's PR 4 (#626) brought up to date with main. Its three
  notifications say what they are on a phone's lock screen, with no client's
  name and no claim's number.
- **2026-12-27:** Codex's finding on §7.79's PR 4 (#626): a client too big for
  one request told its accountant once for each. What a run has told is now kept
  with the client (one empty column), and a later request adds to the same
  notification.
- **2026-12-27:** §7.79's PR 5 (#627) brought up to date with main. A client's
  lock screen says there's something new from the Tax Authority, and nothing of
  what it is.
- **2026-12-27:** §7.79, PR 5 (#627): the same for the client's own people. A
  run that shows them lines in several requests tells them in one notification.
- **2026-12-27:** §7.79: the owner asked for the tax agent's hour to change, not
  the hour of SadekSapExtractor, which runs on the same server. That one runs at
  7:00, or as soon as its Windows user signs in after a late start. The agent's
  is 14:00, so a server switched on at 9:00 doesn't start both together. The
  hour is my choice, for the owner to confirm with the merge.
- **2026-12-27:** §7.79, the owner's decision instead of 14:00: both programs stay
  in the morning, and the agent doesn't run while SadekSapExtractor does; it waits
  until that one is done. The agent's hour is 7:00 again. It gives the other
  five minutes to start, and looks before every client, as the other may start in
  the middle of a run. Only the client being read at that moment can overlap.
- **2026-12-27:** §7.79, the owner's hour for the agent: 8:00, an hour after
  SadekSapExtractor's. It still waits where that one is running. Version 0.1.3.
- **2026-12-27:** §7.79, the owner's final plan for the agent, in place of the
  five minutes it gave the other program, and of sending each client as it's read:
  - 8:00 exactly, or once the server is on. It waits only while the other
    program runs.
  - It says when it reads the portal, in `C:\ProgramData\NizmoTaxAgent\running.json`,
    `{"pid":…,"startedAt":"…"}`, so the other program can wait for it. The file
    is there only while it reads.
  - One question at install: does another program use the portal on this
    server? With no, it never looks or waits.
  - Each client is kept on the server as soon as it's read, and all are sent
    together at the end, in as few requests as they fit in.
  - After any stop it goes on from the client it was on. The ones already
    read are kept, and aren't read again.
  - Reading the other program's saved files was considered and dropped.
- **2026-12-27:** §7.79, my choices in it: a run left unfinished goes on the next
  day too, or a server switched off each evening might never reach the end and
  send nothing. It counts for the day of its last read. A client the agent
  stops on three times is left for the next run. `/api/tax-server/runs` takes
  the clients and the run's end, and `/api/tax-server/clients` is removed: no
  server was ever paired. No migration.
- **2026-12-28:** §7.80 added, on the owner's word, and built (#637): overtime that
  starts waiting for a decision tells whoever decides it, one notice each for
  the days found together. No migration.
- **2026-12-28:** Another fix to §7.74 (#638), reported by the owner: the links
  beside My work this week opened the whole list. Each now opens on what the
  section shows, due in the next seven days, with one's own overdue where the
  section starts with them.
- **2026-12-28:** The side menu's names in the wrong language after signing in,
  found while testing in a browser and started by the owner. Where someone's
  saved language wasn't the browser's, the first page kept nine names (Dashboard
  to Costs) in the browser's language until a reload: `lib/useModules.ts` worked
  them out when the language changed, before its words had loaded, and not again.
  `t` is now the same function until the words change (`lib/useWords.ts`), so a
  memo or an effect depends on `t`, never on the locale in its place. No other
  hook had it: every other one that uses `t` already lists it, but the map
  picker (`components/PointPicker.tsx`), drawn again each time it's opened (#639).
  No migration.
- **2026-12-28:** Names, the last steps started on the owner's word (§3.1),
  as PRs stacked in merge order, none merged before they approve. Taking stock
  of today's code first: the client's area's pages were done with the client
  portal's round 2. Step 8n (#640): the invitation's email, the page it opens,
  and Add person name the office, the client and the sender in the reader's
  language. The tax portal's files aren't touched. No migration.
- **2026-12-28:** Names, step 8o (#641): one's own name in the page's language
  in the account menu, kept by the session in both languages. It comes before
  the notifications, as they name whoever did something from the session. No
  migration.
- **2026-12-28:** Names, step 8p (#642): a person named in a notification is
  named in the reader's language, from the ones sent from now on. The notice
  keeps both names in its details, so there's no migration. A tab still open
  from before shows no name in a new notice until it's reloaded.
- **2026-12-28:** Names, step 8q (#643): a client or a company named in a
  notification is named in the reader's language, but in the tax portal's. No
  migration.
- **2026-12-28:** Names, step 8r (#644): who decided a task or an obligation
  is said in the page's language, from the next decision on. Both names are
  kept in the text that held one, so there's no migration.
- **2026-12-28:** Names, step 8s (#645): who wrote a task's notes, check-ins
  and last edit, paid a cost charged to a client, passed custody on, or changed
  a client message is named in the page's language. An edit keeps its author's
  id from now on. No migration.
- **2026-12-28:** Names, step 8t (#646), the last: the staff screens that still
  named people, clients or a company in English on an Arabic page. No
  migration. What's left in one language, and why, is in step 8t.
- **2026-12-31:** A fix to §7.51 and §7.66 (#654), found reviewing #649:
  custody given by mistake to someone who stayed below zero couldn't be taken
  back, by reversing the transfer or from the audit log, as they held none of
  it. Now what paid the company's debt to them comes back, and is owed again.
  A correction or a return still never takes a balance below zero. No
  migration.
