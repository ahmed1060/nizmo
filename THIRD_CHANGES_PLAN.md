# Third changes: plan

This file holds the third plan: changes moved here to come after
`LATER_CHANGES_PLAN.md`, as the owner asked. It is updated with every
decision and enhancement; the change log at the end records each update.

Each part is marked:

- **Decided**: the product owner agreed to it.
- **Proposed**: suggested, waiting for the product owner's answer.
- **Open**: a question that needs answering before that part is built.

Status: **§1 under way: the owner approved its mock-up and started its code on
28 December 2026. Each merge is on the owner's word.**

## 1. The company's name and icon after sign-in (Decided, under way)

Moved here from `LATER_CHANGES_PLAN.md` §1 on 2026-11-22, as the owner
asked. The owner took it up on a call on 28 December 2026, and every
statement below was checked against the code of that day (`891a5fc1`).

### 1.1 What the owner decided on 28 December

- After someone signs in, their company's name and icon take the place of
  Nizmo's in the browser tab.
- The sign-in page stays Nizmo's.
- Installing from the browser (the home screen on a phone, an app on a
  computer) carries the company's name and icon too, so it's offered only
  after sign-in:
  - the sign-in page has no web app manifest, so a browser doesn't offer to
    install there, and a line on it says to sign in first;
  - after sign-in, a small bar offers to install, with a button;
  - an iPhone has no such button for a site to use, so the bar shows the
    steps there.
- The tab's order, a company with no logo, the Super Admin's tab and a
  client's are as proposed (§1.3).
- The sign-in page's line shows at first, goes into its phone icon after 7
  seconds, and the icon brings it out and puts it back (§1.4).
- Not now takes the bar away for good and moves the offer to the bell's
  list, where it stays until the person says it's installed (§1.4).
- The check-in app keeps Nizmo's name and icon outside (§1.5).

### 1.2 What shows today

| Where | A company's people, any role | A client in the client's area | The Super Admin |
|---|---|---|---|
| Browser tab | "Nizmo — Tasks", Nizmo's icon | "Nizmo" on nearly every page, Nizmo's icon | "Nizmo — Tasks", Nizmo's icon |
| Side bar; on a phone, the top bar's mark and the drawer | The company's name and logo, or its first letter on the brand colour | The office's name and logo, in the top bar | Nizmo's; the company's while one is in view |
| Installed from the browser | Nizmo's name and icon (#606) | The same | The same |
| The check-in app (`mobile/`) | Nizmo's in the phone's list of apps; the company's inside, as on the site | Not for clients | Nizmo's |
| A notification on a device | The company's name as its title (#632), Nizmo's icon | The same | Nizmo's |

So the side bar needs no change: the tab and the installed icon are what
still say Nizmo.

### 1.3 The browser tab

- **The icon** is the side bar's mark: the logo whole on its light plate, so
  a dark logo reads on a dark browser. It follows a changed logo.
- **The name** is in the page's language, as in the side bar.
- **The order (Decided).** The page, then the company, "Tasks — Nile
  Accounting and Auditing". Today Nizmo is first, and it's short. A
  company's name can be 50 characters, and first it would push the page's
  name out of the tab, so all of someone's tabs would read the same. The
  icon says the company either way.
- **A company with no logo (Decided).** The first letter of its name on its
  brand colour, as the side bar draws it.
- **The Super Admin (Decided).** Nizmo's always, with a company in
  view too, as notifications already have it (#632). The side bar goes on
  showing the company in view.
- **A client signed in to the client's area (Decided).** Their office's name
  and logo, as its top bar has, with the page's name.
- **Every page of a signed-in person's**, the step that asks for a mobile
  number included. Signing out, or a session that ends, goes back to
  Nizmo's.
- **What keeps a title of its own:** a client's tax position statement,
  which names the printed PDF, and the privacy policy and the terms, which
  are Nizmo's. The two statements take the company's icon all the same.
- **The tab title bug, fixed in the same work:** a page reached by a link
  has "Nizmo" alone as its title, though it's right when opened by its
  address (found in #356). Next.js sets the root layout's title after
  `components/PageTitle.tsx` has set the page's. Nothing in the code has
  changed that since; it wasn't tried again for this plan.

### 1.4 Installing from the browser

**What it carries.** The name and icon of the company, at the moment it's
installed:

| | Android, Chrome | A computer, Chrome or Edge | iPhone and iPad |
|---|---|---|---|
| How it's offered | The bar's button opens the browser's own question | The same, and an icon in the address bar | Steps only: Share, then Add to Home Screen |
| From the sign-in page, with no manifest | Not offered. Someone can still make a shortcut by hand from the browser's menu | Not offered. "Install page as app" stays in Chrome's menu | Safari offers it on any page and a site can't stop it, so the line there is what guides |
| The name and icon later | Chrome looks at the manifest about once a day and can bring in a new name or icon | Chrome 144 and later asks the person first | Never, until it's removed and added again |
| A long name | Cut under the icon | Cut where the computer has no room | Cut under the icon, and can be edited while adding |

Sources: web.dev (manifest updates; install criteria; installation prompt),
developer.chrome.com (improvements to web app updates), Chrome Help (Use web
apps), webkit.org (Safari 26.0).

**The line on the sign-in page (Decided).** On phones and tablets, under the
card, a phone icon with a line beside it: to have the site on this device
under the company's name, sign in first.

- The line shows as the page opens. After 7 seconds it's drawn into the
  icon, as if it had come out of it.
- Pressing the icon brings the line out, and pressing it again puts it back.
  Brought out by a press, it stays out until the next one. A press before
  the 7 seconds are up stops the count.
- The icon is a button with a name for screen readers, and says whether its
  line is out. Its row keeps its height, so nothing else moves. With reduced
  motion asked for, the line goes and comes with no movement.
- Not inside the installed site or the check-in app.

**The bar after sign-in (Decided).**

- A note above the page (DESIGN.md §5.5), on the Dashboard and on the
  client's area's first page only. It has **Install app** (an iPhone has the
  steps in its place), **Installed** and **Not now**.
- It stays until one of them is chosen. **Not now** takes it off the page
  for good, however many times the site is opened, and moves the offer to
  the bell's list: the bar is drawn into the bell, with no movement where
  reduced motion is asked for.
- In the bell it's under the panel's top, where the offer to turn on
  notifications is (`components/notifications/DeviceAsk.tsx`), with
  **Install app** or the steps, and **Installed**. It isn't counted in the
  bell's red number, which is for unread notifications.
- **Installed**, on the bar or in the bell, ends it: it's shown nowhere
  again in that browser. The bell takes the place of the account menu's
  Install app that was proposed first.
- On Android and computers it's there only while the browser says it can
  install, and the browser says when it's done, so it ends by itself. Chrome
  waits for a tap and 30 seconds on the site before it says so.
- On an iPhone, Safari can't tell the site that it's on the home screen, so
  the person's own **Installed** is what ends it. The steps there are the
  same as those for notifications, so the bell shows the two as one item.
- Never inside the installed site itself, in the check-in app, or in an
  office's preview of the client's area.

**Where the choice is kept: in the browser, with no database change.**

- Installing belongs to one browser on one device, so the choice does too.
  Someone who presses Installed on their phone is still offered it on their
  computer, where it isn't installed.
- It's a cookie that the server sets, renewed as the site is used, and it
  stays through signing out. The page's own storage would not do: Safari
  clears it after 7 days of use without a visit to the site, and the bar
  would come back.
- Clearing the browser's data, or a private window, brings the bar back.
- The other way, a choice kept with the person's account, needs new columns
  for staff and for clients, and one press on a phone would hide the offer on
  a computer that never had it. Not proposed. If it's wanted, the database
  change needs the owner's own yes.

**Those who installed it already.**

- Nothing breaks. The manifest keeps its `id` (`/`), so it stays the same
  installed site, and its notifications go on arriving.
- On an iPhone it goes on showing Nizmo's name and icon. To change it, the
  person removes it, adds it again after signing in, and turns
  notifications on again from the bell, as they belong to the installed
  copy.
- On Android and computers, Chrome may bring in the company's, or ask first.

**Someone from another company, or a shared computer.** Everything inside is
of whoever is signed in, while the icon stays the first company's: for good
on an iPhone, and on Android and computers until Chrome brings in the other
company's, or asks. One browser profile holds one installed Nizmo. Signed
out, it opens the sign-in page, which has no manifest, so there's nothing
there to turn it back into Nizmo's. A person belongs to one company, so this
is a shared device's case alone, and it's left as it is.

**Notifications on an iPhone** need the site installed (iOS 16.4 or later),
so the bell's own steps there (`device_notices_iphone`) say the company's
name in place of Nizmo's, and are the same steps as the bar's. In the
installed copy, the bell then offers to turn notifications on, as now.

### 1.5 The check-in app (`mobile/`, Capacitor around the website)

- An app's name and icon are fixed in its build. iOS and Android can only
  switch between icons built into the app, iOS tells the person when it
  does, and the name can't change.
- **Decided:** its icon stays Nizmo's, and the company's name and logo show
  inside after sign-in. That is how it works already, so it needs no work.
  The other way, a build for each company with its own store listing, is much
  more upkeep, and the installed site already carries the company's own.
- A company with the Mobile App add-on has both: checking in works in the
  check-in app alone, and the installed site carries the company's own icon,
  so the two are told apart on the phone.

### 1.6 The steps

No migration. `sharp`, which draws the icons, came with Next.js already and
is now named in `package.json`. Each is a PR with a Codex review, merged
on the owner's word:

1. **The tab:** the name, the icon and the title bug, for a company's people
   and for clients. The Branding tab's hint says the logo shows there too.
   **Built, merged on the owner's word and live on 28 December 2026 (#648).**
   Not tried yet on a signed-in account.
2. **What's installed:** the logo drawn as a square icon at the sizes phones
   ask for; the manifest and the iPhone's name and icon for the signed-in
   person's company; none on the sign-in page, and the phone icon with its
   line. **Built, in #650, not merged.** The icon's address is signed and
   opens with no session, as a phone may ask for it without one; it gives
   only the small picture of the logo.
3. **The bar:** the offer, the iPhone's steps, the item in the bell's list,
   the cookie that keeps the choice, and the bell's steps in the company's
   name.

**To try on the preview before step 2 is merged,** as documents alone don't
settle it:

- the manifest and the icons are asked for with the person's session
  (`crossorigin="use-credentials"`), on each browser;
- a tab whose icon needs a session, in Safari and Firefox;
- an iPhone older than iOS 26, where a page added from the sign-in page with
  no manifest may open in Safari and have no notifications;
- that Chrome offers to install after a sign-in that doesn't reload the
  page;
- that someone else's sign-in, or signing out, leaves an installed copy
  working and its notifications arriving;
- a WebP logo, which the tool that would draw the square may not take.

**Found, not in this work:** a notification's own icon on Android and
computers is Nizmo's, though its title is the company's.

## Change log

- **2026-11-22:** Plan started with the company's name and icon, moved
  from `LATER_CHANGES_PLAN.md` §1 as the owner asked, with its open
  questions: the app's way, (a) or (b), and what a company without a logo
  shows.
- **2026-12-28:** The owner took §1 up on a call: after sign-in the browser
  tab shows the company's name and icon, and the sign-in page stays
  Nizmo's. On the same call, installing from the browser was added: only
  after sign-in, with a line on the sign-in page, a bar with a button, and
  an iPhone's steps. §1 checked against today's code and written again:
  there is a manifest now (#606), the side bar already shows the company's
  name and logo, and Android can bring in a new name as well as an icon. The
  order in the tab, a company with no logo, the Super Admin's tab, a
  client's, the bar's behaviour and the app's way are Open, each with what's
  proposed.
- **2026-12-28, later:** On the same call the owner agreed to the order in
  the tab, the first letter for a company with no logo, Nizmo's own for the
  Super Admin, and the office's for a client. The sign-in page's line goes
  into its phone icon after 7 seconds. Not now moves the offer to install
  to the bell's list until the person says it's installed, in place of the
  account menu's Install app; the choice is kept in the browser, so there is
  still no database change. Open: the check-in app's own name and icon.
- **2026-12-28, code started:** The owner agreed that the check-in app keeps
  Nizmo's name and icon outside, so nothing in §1 is Open, and started the
  code: §1.6's three steps, in order.
- **2026-12-28, step 1 live, step 2 built:** The tab went live on the owner's
  word (#648). What's installed, with the sign-in page's line, is #650. A
  WebP logo is drawn like the others, and a letter is drawn from outlines of
  the app's own typefaces.
