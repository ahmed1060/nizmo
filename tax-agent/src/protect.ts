import { spawnSync } from "node:child_process"
import { mkdirSync } from "node:fs"
import { join } from "node:path"

/**
 * Windows' own protection for this computer (DPAPI, for the machine): what
 * it seals opens on this computer alone, so a copy of the file is no use
 * anywhere else. Anyone on the computer could ask it to open, so the folder
 * is also closed to all but administrators and the service.
 */
export type Protector = { seal(secret: Buffer): Buffer; open(sealed: Buffer): Buffer }

/** A program of Windows' own, by its whole path. */
export const system = (...path: string[]) => join(process.env.SystemRoot ?? "C:\\Windows", "System32", ...path)

/** Runs a script, giving it the bytes through standard input: what's on a command line can be seen by others. */
function powershell(script: string, bytes: Buffer) {
    return spawnSync(system("WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", script], { input: bytes.toString("base64"), encoding: "utf8", windowsHide: true, timeout: 60_000 })
}

function dpapi(call: "Protect" | "Unprotect", bytes: Buffer): Buffer {
    const script = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); [Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${call}($b,$null,[Security.Cryptography.DataProtectionScope]::LocalMachine)))`
    const ran = powershell(script, bytes)
    if (ran.status !== 0 || !ran.stdout) {
        throw new Error(call === "Protect"
            ? "Windows couldn't encrypt the logins on this computer."
            : "The saved logins don't open on this computer. If the folder came from another one, delete its data folder and add the clients again.")
    }
    return Buffer.from(ran.stdout, "base64")
}

export const windowsProtector: Protector = { seal: secret => dpapi("Protect", secret), open: sealed => dpapi("Unprotect", sealed) }

/**
 * The number of the service's own account, NT SERVICE\NizmoTaxAgent, which
 * Windows makes from the service's name, so it's the same everywhere and can
 * be let in before the service is installed. Not Local System: Microsoft
 * Edge refuses to open for it, and the service needs none of its rights.
 */
export const SERVICE_SID = "S-1-5-80-2557225840-3014449907-570318393-4180127794-477662082"

/** Full rights, for what's in the folder too, and nothing from the folder above it. */
export const PRIVATE = `D:P${["S-1-5-32-544", "S-1-5-18", SERVICE_SID].map(sid => `(A;OICI;FA;;;${sid})`).join("")}`

/** The same, and everyone signed in to the computer may read: the folder that says when the agent runs (./running). */
export const READABLE = `${PRIVATE}(A;OICI;0x1200a9;;;S-1-5-11)`

/** Folders, made, and given these rights alone. Not with icacls, which refuses the service's number until the service is installed. */
function folders(rights: string, ...paths: string[]): string | null {
    for (const path of paths) mkdirSync(path, { recursive: true, mode: 0o700 })
    if (process.platform !== "win32") return null
    const script = `$ErrorActionPreference='Stop'; $paths=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())).Split([char]10); foreach ($path in $paths) { $rights=New-Object System.Security.AccessControl.DirectorySecurity; $rights.SetSecurityDescriptorSddlForm('${rights}',[System.Security.AccessControl.AccessControlSections]::Access); [System.IO.Directory]::SetAccessControl($path,$rights) }`
    const ran = powershell(script, Buffer.from(paths.join("\n"), "utf8"))
    return ran.status === 0 ? null : (ran.stderr || ran.error?.message || "Windows refused").trim().split(/\r?\n/)[0]
}

/** Folders of what's private, closed each time to all but administrators, Windows itself and the service. */
export function privateFolders(...paths: string[]): void {
    const refused = folders(PRIVATE, ...paths)
    if (refused !== null) throw new Error(`The agent's folders couldn't be closed to other people. Open Command Prompt as administrator and try again. (${refused})`)
}

/** The folder others may read and only the agent may change. */
export function readableFolder(path: string): void {
    const refused = folders(READABLE, path)
    if (refused !== null) throw new Error(`${path} couldn't be made ready for the other program. Open Command Prompt as administrator and try again. (${refused})`)
}
