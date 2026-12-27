# Nizmo tax agent

Nizmo's program on the office's server. Every day at 8:00 it signs in to the
Egyptian tax portal as each client, reads the client's claims, letters, alerts
and bell notifications, and sends them to Nizmo over HTTPS. It only reads:
nothing on the portal is changed, and no file is downloaded. Nothing reaches
the server from the internet: the agent only connects out.

The clients' usernames and passwords stay on the server, encrypted, and are
never sent to Nizmo.

## What you need

- A Windows computer that stays on, with **Microsoft Edge**, which Windows
  comes with. Windows 10 or later, or Windows Server 2016 or later. Edge is
  opened hidden, so nobody has to be signed in to Windows.
- Each client's login on the tax portal. One login opens one client.
- Each client's **tax number** saved on the client in Nizmo, so what's sent is
  matched to it. One that isn't can be matched later.
- Someone who may set up the tax server in Nizmo: **Company Settings → Client
  portal → Tax server**.

## Install

1. Get the package, `nizmo-tax-agent-windows`: in GitHub, **Actions → Tax
   agent → Run workflow**, and download it once it's done.
2. Unzip all of it to `C:\Program Files\Nizmo Tax Agent`, its `node_modules`
   folder included: it's what opens Microsoft Edge. Not a person's own folder,
   such as Downloads, which the service can't read.
3. Open **Command Prompt as administrator** and go to that folder:

   ```
   cd "C:\Program Files\Nizmo Tax Agent"
   ```

   If the window is **PowerShell**, put `.\` before each command here, as in
   `.\nizmo-tax-agent.exe check`.
4. In Nizmo, choose **Add the server**. Pair this computer with Nizmo's address
   and the code shown:

   ```
   nizmo-tax-agent.exe enrol https://nizmo.vercel.app K7QD-2MXP
   ```

## The clients' logins

An Excel file with three columns, in this order: tax number, username,
password. A row of headings is fine. Spaces at the start or end of a cell are
left out, a password's too; spaces inside it stay.

```
nizmo-tax-agent.exe clients import C:\clients.xlsx
```

A row that misses something is named by its number, and the others are added.
Then delete the Excel file: it still shows the passwords.

Try one client. This reads the portal and sends nothing:

```
nizmo-tax-agent.exe probe 100200301
```

Add `--show` to see each line as it would be sent.

| Command | What it does |
| --- | --- |
| `nizmo-tax-agent.exe clients list` | Shows the clients here, and whose password was refused |
| `nizmo-tax-agent.exe clients set 100200301` | Adds or changes one login, asking for it |
| `nizmo-tax-agent.exe clients remove 100200301` | Forgets one login |

These work while the service runs.

## Start it

1. In Nizmo, choose **Office server** for where tax positions come from.
2. Read and send every client once, by hand:

   ```
   nizmo-tax-agent.exe check
   ```

   Its last line is `Run:` with how many were sent and how many weren't
   finished. Nizmo's **Run problems** page says what stopped each of those.
3. Install the service, which does the same every day at 8:00:

   ```
   nizmo-tax-agent-service.exe install
   nizmo-tax-agent-service.exe start
   ```

A computer that's off at 8:00 runs once it's on. A run the connection stopped
goes on half an hour later, up to five times in a day.

## Beside SadekSapExtractor

Where that program is on the same computer, in `C:\SadekSapExtractor` (or that
folder on `D:`, `E:` or `F:`), the agent waits while it runs. Nothing in it is
changed.

- At 8:00, and when the computer is switched on later, the agent gives it five
  minutes to start. If it does, the agent starts once it's done, even after midnight.
- The agent looks again before every client. If that program starts in the
  middle of the agent's run, the agent finishes the client it's on, waits, and
  goes on from there.
- `check` by hand waits too. Ctrl+C stops it.

`logs\agent.log` says `It waits whenever the program in C:\SadekSapExtractor is
running` when the agent starts. If that line isn't there, the program is in
another folder, and the agent doesn't know of it.

## If something goes wrong

- **Is it running?** `nizmo-tax-agent-service.exe status`. What it did is in
  `logs\agent.log`.
- **A password was refused.** It isn't tried again until it's changed, so the
  portal doesn't lock the account, and Nizmo shows an alert. Change it with
  `clients set`; the next run uses it.
- **To run now, or pair again,** stop the service first, and start it after:

  ```
  nizmo-tax-agent-service.exe stop
  nizmo-tax-agent.exe check
  nizmo-tax-agent-service.exe start
  ```
- **Moving to another computer.** The logins open only on the computer they
  were added on. Install the agent there, pair it with a new code, and import
  the Excel file again. Then uninstall it here
  (`nizmo-tax-agent-service.exe uninstall`) and delete its folder.
- **A newer version.** Stop the service, unzip the new package over the old
  one, and start it. The `data` folder stays as it is.

## Its files

| | |
| --- | --- |
| `data\clients.json` | The logins, each encrypted, with a key Windows seals for this computer |
| `data\state.json` | Nizmo's address, this computer's token, and the last run's day |
| `logs\agent.log` | What it did, never with a username or a password |

Only administrators and the service may open `data` and `logs`.

The service runs under an account of its own, `NT SERVICE\NizmoTaxAgent`, which
Windows makes with it: there's no password to look after, and it has none of the rights
of an administrator. Don't change it to Local System, which Microsoft
Edge refuses to open for.

## Working on it

`npx vitest run tax-agent` from the repository's root. The tests that read the
portal use a stand-in with made-up clients, in a real browser, and are skipped
where the agent's packages (`npm ci` here) or a browser are missing. The Tax
agent workflow runs them all with Microsoft Edge, then proves the package and
its service (`scripts/prove.mjs`).
