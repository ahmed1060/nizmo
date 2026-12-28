# Third changes: plan

This file holds the third plan: changes moved here to come after
`LATER_CHANGES_PLAN.md`, as the owner asked. It is updated with every
decision and enhancement; the change log at the end records each update.

Each part is marked:

- **Decided**: the product owner agreed to it.
- **Proposed**: suggested, waiting for the product owner's answer.
- **Open**: a question that needs answering before that part is built.

Status: **§1 in planning, started by the owner on 28 December 2026. No code
until the owner approves its mock-up; then each merge is on the owner's
word.**

## 1. The company's name and icon after sign-in (Decided, some points Open)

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
- **The order (Open).** Proposed: the page, then the company, "Tasks — Nile
  Accounting and Auditing". Today Nizmo is first, and it's short. A
  company's name can be 50 characters, and first it would push the page's
  name out of the tab, so all of someone's tabs would read the same. The
  icon says the company either way.
- **A company with no logo (Open).** Proposed: the first letter of its name
  on its brand colour, as the side bar draws it.
- **The Super Admin (Open).** Proposed: Nizmo's always, with a company in
  view too, as notifications already have it (#632). The side bar goes on
  showing the company in view.
- **A client signed in to the client's area (Open).** Proposed: their
  office's name and logo, as its top bar has, with the page's name.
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

**The line on the sign-in page.** On phones and tablets, under the card: to
have the site on this device under the company's name, sign in first. Not
inside the installed site or the check-in app.

**The bar after sign-in (its behaviour Open).** Proposed:

- a note above the page (DESIGN.md §5.5), on the Dashboard and on the
  client's area's first page only, not on every page;
- **Install app** and **Not now**. Not now takes it away for good in that
  browser, as the bell's offer does, and **Install app** stays in the
  account menu for later;
- on Android and computers it's there only while the browser says it can
  install: so never once it's installed, and not in a browser that can't.
  Chrome waits for a tap and 30 seconds on the site before it says so;
- on an iPhone, Safari can't tell the site that it's already on the home
  screen, so the bar stays in Safari until Not now;
- never inside the installed site itself, nor in the check-in app.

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
name in place of Nizmo's, and are the same steps as the bar's.

### 1.5 The check-in app (`mobile/`, Capacitor around the website)

- An app's name and icon are fixed in its build. iOS and Android can only
  switch between icons built into the app, iOS tells the person when it
  does, and the name can't change.
- **Open: (a) or (b).**
  - **(a), proposed:** its icon stays Nizmo's, and the company's name and
    logo show inside after sign-in. That is how it works already, so it
    needs no work.
  - **(b):** a build for each company, each with its own store listing, and
    much more upkeep.
- A company with the Mobile App add-on has both: checking in works in the
  check-in app alone, and the installed site carries the company's own icon,
  so the two are told apart on the phone.

### 1.6 The steps

No migration, and no new package. Each is a PR with a Codex review, merged
on the owner's word:

1. **The tab:** the name, the icon and the title bug, for a company's people
   and for clients. The Branding tab's hint says the logo shows there too.
2. **What's installed:** the logo drawn as a square icon at the sizes phones
   ask for; the manifest and the iPhone's name and icon for the signed-in
   person's company; none on the sign-in page, and the line on it.
3. **The bar:** the offer, the iPhone's steps, Install app in the account
   menu, and the bell's steps in the company's name.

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
