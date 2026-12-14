import { describe, expect, it, beforeAll } from "vitest"
import { execFileSync } from "node:child_process"
import { mkdtempSync, writeFileSync, chmodSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

/**
 * The backup scripts (LATER_CHANGES_PLAN.md §7.54) run against a stand-in
 * rclone, so what they do when Drive fails can be checked here and not
 * found out during a restore.
 */
const COMMON = resolve("scripts/backup/common.sh")
let bin: string

beforeAll(() => {
    bin = mkdtempSync(join(tmpdir(), "fake-rclone-"))
    const fake = join(bin, "rclone")
    // `config dump` gives common.sh a key; `lsf` answers as FAKE_LSF says:
    // "ok" lists two dated folders, "missing" is rclone's directory-not-found
    // (exit 3), "fail" is any other error (exit 1).
    writeFileSync(fake, `#!/usr/bin/env bash
case "$1" in
  config) echo '{"mirror":{"password":"x"}}' ;;
  lsf)
    case "$FAKE_LSF" in
      ok) printf '2026-12-20_0317/\\n2026-12-21_0317/\\nassets-changes/\\n' ;;
      missing) echo "directory not found" >&2; exit 3 ;;
      *) echo "googleapi: Error 500" >&2; exit 1 ;;
    esac ;;
esac
`)
    chmodSync(fake, 0o755)
})

/** Runs `script` with common.sh sourced, as the backup scripts do. */
function run(script: string, lsf: "ok" | "missing" | "fail") {
    try {
        const out = execFileSync("bash", ["-c", `set -euo pipefail\n. "${COMMON}"\n${script}`], {
            env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_LSF: lsf },
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
        })
        return { code: 0, out }
    } catch (e: any) {
        return { code: e.status as number, out: String(e.stdout ?? "") }
    }
}

describe("a failed Drive listing stops the run", () => {
    it("lists the dated folders when Drive answers", () => {
        const r = run('D=$(dated_dirs gdrive:daily)\necho "$D"', "ok")
        expect(r.code).toBe(0)
        expect(r.out.trim().split("\n")).toEqual(["2026-12-20_0317", "2026-12-21_0317"])
    })

    it("treats a folder that isn't there yet as empty", () => {
        const r = run('D=$(dated_dirs gdrive:manual)\necho "[$D]"', "missing")
        expect(r).toEqual({ code: 0, out: "[]\n" })
    })

    it("does not read a failed listing as no history", () => {
        // A restore that skipped a day's changes because Drive failed to list
        // them would put back the newer version of a file under the same name,
        // and pass the name-only completeness check.
        const r = run('D=$(dated_dirs gdrive:daily)\necho "went on with [$D]"', "fail")
        expect(r.code).not.toBe(0)
        expect(r.out).not.toContain("went on")
    })

    it("does not read a failed listing of one day's changes as none", () => {
        const r = run('C=$(list_dir --max-depth 1 gdrive:daily/2026-12-21_0317/assets-changes)\necho "went on"', "fail")
        expect(r.code).not.toBe(0)
        expect(r.out).not.toContain("went on")
    })

    it("is how the restore reads every day it steps back through", () => {
        const restore = readFileSync("scripts/backup/assets-restore.sh", "utf8")
        expect(restore).not.toMatch(/2>\/dev\/null/)
        expect(restore).not.toMatch(/for d in \$\(dated_dirs/)
        expect(restore).toMatch(/list_dir --max-depth 1 "gdrive:daily\/\$d\/assets-changes"/)
    })
})
