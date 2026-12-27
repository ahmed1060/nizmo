import { NextResponse } from "next/server"
import { refuse } from "@/lib/program-api"
import { withTaxServerHandler } from "@/lib/tax-server/handler"
import { readRunSent } from "@/lib/tax-server/received"
import { finishRun } from "@/lib/services/tax-server-receive.service"

/**
 * The end of a run of the office's tax server (TAX_SERVER_BUILD_PLAN.md, Task
 * 7). Body: `{ runId, failed: [{ taxNumber, name, error }] }`. A run is every
 * client on the server: each was sent, or is in `failed`. Too many for one
 * request come in several, each but the last with `more: true`.
 */
export const maxDuration = 60

export const POST = withTaxServerHandler(async (_req, server, body) => {
    const run = readRunSent(body)
    if (!run) return refuse(400, "INVALID_BODY", "Send runId, and failed: the clients that couldn't be read.")
    return NextResponse.json({ success: true, data: await finishRun(server, run, new Date()) })
})
