import { NextResponse } from "next/server"
import { appOrigin } from "@/lib/app-origin"
import { refuse } from "@/lib/program-api"
import { withTaxServerHandler } from "@/lib/tax-server/handler"
import { readClientSent } from "@/lib/tax-server/received"
import { receiveClient } from "@/lib/services/tax-server-receive.service"

/**
 * One client, as the office's tax server read it on the tax portal
 * (TAX_SERVER_BUILD_PLAN.md, Task 6): its claims, letters, alerts and bell
 * notifications, each section whole or not at all. Answers what became of
 * each: saved, refused for what's wrong in it, or kept as it was. The same
 * request may be sent again: it changes nothing the second time.
 */
export const maxDuration = 60

export const POST = withTaxServerHandler(async (req, server, body) => {
    const sent = readClientSent(body)
    if ("problem" in sent) {
        return sent.problem === "too_many"
            ? refuse(400, "TOO_MANY_ITEMS", "A section has more lines than can be taken at once.")
            : refuse(400, "INVALID_BODY", "Send runId, taxNumber, readOn and sections.")
    }
    return NextResponse.json({ success: true, data: await receiveClient(server, sent, new Date(), appOrigin(req.url)) })
})
