import { NextResponse } from "next/server"
import { appOrigin } from "@/lib/app-origin"
import { refuse } from "@/lib/program-api"
import { withTaxServerHandler } from "@/lib/tax-server/handler"
import { readRunSent } from "@/lib/tax-server/received"
import { receiveRun } from "@/lib/services/tax-server-receive.service"

/**
 * A run of the office's tax server (TAX_SERVER_BUILD_PLAN.md, Tasks 6 and 7),
 * sent once it's over, in as few requests as it fits in. Body:
 * `{ runId, clients: [{ taxNumber, name, readOn, sections }], failed: [{ taxNumber, name, error }] }`.
 *
 * Each client is taken or refused by itself, and `clients` in the answer says
 * what became of each, in order: ones past its end weren't reached, and are
 * sent again. `failed`, the clients that couldn't be read, ends the run: it's
 * left out until the last request. Too many of them for one come in several,
 * each but the last with `more: true`. The same request may be sent again: it
 * changes nothing the second time.
 */
export const maxDuration = 60

export const POST = withTaxServerHandler(async (req, server, body) => {
    const run = readRunSent(body)
    if (!run) return refuse(400, "INVALID_BODY", "Send runId, with clients, or failed: the clients that couldn't be read.")
    return NextResponse.json({ success: true, data: await receiveRun(server, run, appOrigin(req.url)) })
})
