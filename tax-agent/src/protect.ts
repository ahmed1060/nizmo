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

const system = (...path: string[]) => join(process.env.SystemRoot ?? "C:\\Windows", "System32", ...path)

function dpapi(call: "Protect" | "Unprotect", bytes: Buffer): Buffer {
    // Through standard input: what's on a command line can be seen by others.
    const script = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); [Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${call}($b,$null,[Security.Cryptography.DataProtectionScope]::LocalMachine)))`
    const ran = spawnSync(system("WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", script], { input: bytes.toString("base64"), encoding: "utf8", windowsHide: true, timeout: 60_000 })
    if (ran.status !== 0 || !ran.stdout) {
        throw new Error(call === "Protect"
            ? "Windows couldn't encrypt the logins on this computer."
            : "The saved logins don't open on this computer. If the folder came from another one, delete its data folder and add the clients again.")
    }
    return Buffer.from(ran.stdout, "base64")
}

export const windowsProtector: Protector = { seal: secret => dpapi("Protect", secret), open: sealed => dpapi("Unprotect", sealed) }

/** The folder of what's private, made, and closed each time to all but administrators and the service (Local System). */
export function privateFolder(path: string): void {
    mkdirSync(path, { recursive: true, mode: 0o700 })
    if (process.platform !== "win32") return
    // By their numbers: the names are translated in an Arabic Windows.
    const ran = spawnSync(system("icacls.exe"), [path, "/inheritance:r", "/grant:r", "*S-1-5-32-544:(OI)(CI)F", "*S-1-5-18:(OI)(CI)F"], { encoding: "utf8", windowsHide: true })
    if (ran.status !== 0) throw new Error("The data folder couldn't be closed to other people. Open Command Prompt as administrator and try again.")
}
