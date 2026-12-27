# The tax server: plan

Nizmo's own tax agent, on the office's server, reads the Tax Authority's
portal for every client and sends what it finds to Nizmo, in place of staff uploading a file for
each client by hand.

**Status:** design and mockups approved by the owner, 2026-12-24. Nothing
is built. The steps are in `TAX_SERVER_BUILD_PLAN.md`.

---

## 1. What it covers

| Section | On the portal | What Nizmo keeps | Client sees it |
|---|---|---|---|
| Claims | المطالبات | The figures | By itself, on today's Tax position page |
| Official letters | مستنداتي | A line: date, title, number. No PDF | By the company's setting (§5) |
| Alerts | التنبيهات | Type, importance, text | By the company's setting (§5) |
| Bell notifications | إشعارات الجرس | Title, text, date | By the company's setting (§5) |

**Later, over the same connection:** returns, other forms, returns due,
payments, the tax profile, VAT return figures and e-invoices. The old tax
site is left out, as it asks for a captcha each time.

## 2. The connection (as the fingerprint program's, the owner's ask, 2026-12-24)

- The program is Nizmo's own, built in this repository beside the
  fingerprint's (Decided by the owner, 2026-12-24). SadekSapExtractor stays
  the office's own tool for its internal work: Nizmo doesn't use it or
  change it. It showed how the portal answers.
- It runs on the office's server, with the Microsoft Edge already on
  Windows. The clients' logins are added there from an Excel file or one by
  one, kept encrypted on that computer, and never reach Nizmo.
- It only reads the portal, every day at 8:00, or once the computer is on.
  A password the portal refuses isn't tried again until it's changed.
- It asks one question at install: whether another program on that computer
  uses the portal (§7.79). With yes, as for the office's own tool,
  SadekSapExtractor, it waits while that one runs, and says when it reads
  itself, so that one can wait too. With no, it never waits.
- Each client read is kept on that computer, as closed as the logins, and all
  are sent to Nizmo together at the end. A run cut off goes on from the
  client it was on.
- It's set up as the fingerprint program is (`ATTENDANCE_PLAN.md` §17):
  - the Super Admin's switch, **The company sets up its own tax server**,
    off to start: until it's on, only the Super Admin sets it up;
  - with it on, whoever holds a new permission, **Set up the tax server**,
    which only the built-in Admin role gets;
  - **Add**, with a name, asking for the authenticator code first where
    the high-risk confirmation is on;
  - a code shown once, that works once, for 30 minutes, typed into the
    program, which gets its own key;
  - a row with its state, the computer's name, the program's version and
    when it last sent;
  - its menu: New code, Move to another PC, and Revoke, which asks first
    and stops it at once. What it sent stays;
  - a round "i" that opens the setup steps on a page of their own.
- **What differs:**
  - one server at a time for a company, where the fingerprint can have
    several programs;
  - it runs once a day rather than calling every minute, so its state goes
    by its last run: Connected, Waiting to connect, Not heard from after 3
    days, or Last run had problems, naming what failed.
- The program only calls out to Nizmo. Nothing is opened on the office's
  network. It needs the client portal in the company's package.

## 3. The company's setting: where figures come from

- **Bookmark** (how it is today, and to start) or **Office server**. One of
  the two.
- An ordinary company setting: a card on the Client portal tab, changed by
  whoever changes that tab's other settings, and in the audit log.
- With Office server on, staff can't upload the file by hand.
- Changing it keeps everything already there. With Bookmark on, what a
  server sends is refused.

## 4. Matching the clients

- Each client gets a **tax number**, digits only, used by one client in the
  company. Zeros at its start don't matter when matching.
- A number Nizmo doesn't know goes on a **Not matched** list, with the name
  the tax portal gives it. Staff who may update tax positions are told once. Staff pick the client there, and the next run
  fills it in.
- Archived clients aren't updated.

## 5. What clients see

- Claims show by themselves, as today.
- A new **Notifications** tab in company settings has a choice for each of
  the other three:

| Setting | Choices | To start |
|---|---|---|
| Official letters | Automatic, or When staff show it | Automatic |
| Alerts | Automatic, or When staff show it | Automatic |
| Bell notifications | Automatic, or When staff show it | Automatic |

- **Automatic:** a new one shows in the client's portal at once, with a
  notification.
- **When staff show it:** it's for staff only until someone presses Show to
  client. The client gets the notification then.
- With either, staff can press **Hide from client** on any line.
- **Who changes them:** the company's owners. Where it has no owner, its
  Admins. Once an owner is marked, its Admins see the choices and can't
  change them. The Super Admin can, as with every setting.
- Changing one is for what comes after it. What clients already see stays.
- Letters show the line only. To give a client the PDF, staff upload that
  one file to a records section shared with them, as they can today.

- **Decided on the mockups (2026-12-24):** letters, alerts and bell
  notifications are one list with a filter, for staff and for clients, and
  the buttons are Show to client and Hide from client, as for records.
- **Built (2026-12-26):** the Notifications tab asks for no permission. It
  shows to every Admin of a company whose package has the client portal, and
  an owner who has left the company no longer counts. Hiding a line takes its
  notification back from the client too, and hiding the last one takes the
  tab away. An archived client's lines can be hidden, not shown.

## 6. Each run

- For each client and section, the program sends the whole list as the
  portal shows it now. Nizmo works out what's new and what changed.
- **Claims:** one that's no longer on the list is no longer open, as with
  today's file. A claim that can't be read keeps that client's old figures,
  and staff are told which claim.
- **Letters, alerts and bell notifications** are matched by number, so
  nothing is announced twice, even if the program starts again from
  nothing. One that drops off the portal stays in Nizmo.
- **A letter's state:** New, or File not downloaded yet.
- **A section that failed** isn't replaced. Nizmo keeps what it has, with
  its date.
- **The first run is quiet:** no notifications, and its letters, alerts and
  bell notifications are for staff only, as they can be years old. Staff
  can share any of them.

## 7. Notifications

- **Staff:** one for each client in each run, such as "2 new letters, 3 new
  alerts". It goes to the client's responsible accountant, or to whoever
  may update tax positions where there's none.
- **Clients:** one for each run, in the portal, in their language.
- **The update email** is sent only when the claims really changed, still
  one a day at most. Today every upload sends one, which with a daily run
  would be an email every day.
- **The server went quiet:** nothing for 3 days gives whoever may set the
  server up a red notification, which goes by itself at its next run, as
  the fingerprint's does.
- **The portal refused a client's password** (asked for by the owner,
  2026-12-25): a red notification for that client, to its responsible
  accountant, or to whoever may update tax positions where there's none,
  and to whoever may set the server up. It stays at the top until the
  portal accepts the password. The client's page shows staff the same
  alert above the figures, with the day they're from. Clients see neither.

## 8. Who may do what

| Action | Who |
|---|---|
| Add, move or revoke the server | The Super Admin; and with the switch on, whoever holds Set up the tax server |
| Choose Bookmark or Office server | Whoever changes the Client portal tab's settings |
| Choose what reaches clients automatically | An owner, or an Admin where there's no owner |
| Match clients, show and hide | Whoever may update tax positions |
| See letters, alerts and bell notifications | Whoever may see tax positions |

Adding, removing, changing a setting, showing and hiding are all in the
audit log.

## 9. The last day to pay (Decided, 2026-12-24)

- Nizmo uses one date and one name for it, whichever way the claims come
  in: **آخر موعد للسداد قبل الغرامة**, as today. A claim is late once it
  has passed.
- The program calls the same column **تاريخ انتهاء المطالبة**. What it
  sends under that name is saved as the last day to pay, and the other
  name is never shown in Nizmo.
- On the first real run, one claim's date is compared with the portal's.

## 10. To check on a real run

- That each bell notification has a number of its own. The program takes
  the first field that looks like a number, and one that's the same on all
  of them would make them look like one notification.
- The names of the alerts' fields.

## 11. Steps

1. Mockups: the server, the two settings, Not matched, and a client's letters and
   alerts, for staff and in the portal.
2. The connection and the tax number.
3. The setting, claims, Not matched and last run's problems.
4. Nizmo's tax agent and its setup steps, then a first real client.
5. Letters, alerts and bell notifications for staff, with notifications.
6. The same in the client portal, with the three settings, Show and Hide.

`CLIENT_PORTAL_PLAN.md` §4.2 says claims come only from the portal's file.
Step 3 changes that to the file or the office's server.
