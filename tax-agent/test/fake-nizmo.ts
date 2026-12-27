import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { PROGRAM_BODY_LIMIT } from "@/lib/program-limits"
import { readClaims, readClientSent, readNotices, readRunSent, type ClientSent, type RunSent } from "@/lib/tax-server/received"

/** A stand-in for Nizmo, which reads what it's sent with Nizmo's own code (lib/tax-server/received.ts). */
export async function fakeNizmo() {
    const sent: ClientSent[] = [], runs: RunSent[] = []
    let raw = ""
    const state = { code: "K7QD-2MXP", token: "tok-1", answers: [] as { status: number; code?: string }[], requests: 0 }
    const server = createServer(async (req, res) => {
        let body = ""
        for await (const chunk of req) body += chunk
        raw += body
        state.requests++
        const answer = (status: number, data: unknown) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(data))
        const refuse = (status: number, code: string) => answer(status, { success: false, code, error: `${code}.` })
        const instead = state.answers.shift()
        if (instead?.status === 0) return req.socket.destroy()
        if (instead && instead.status !== 200) return refuse(instead.status, instead.code ?? "X")
        if (Buffer.byteLength(body) > PROGRAM_BODY_LIMIT) return refuse(413, "BODY_TOO_LARGE")
        const json = JSON.parse(body)
        if (req.url === "/api/tax-server/enrol") {
            if (json.code !== state.code) return refuse(400, "ENROLMENT_CODE_INVALID")
            state.code = ""
            return answer(201, { success: true, data: { token: state.token, name: "Office server", company: "Amana" } })
        }
        if (req.headers.authorization !== `Bearer ${state.token}`) return refuse(401, "UNAUTHENTICATED")
        if (req.url === "/api/tax-server/clients") {
            const read = readClientSent(json)
            if ("problem" in read) return refuse(400, read.problem === "too_many" ? "TOO_MANY_ITEMS" : "INVALID_BODY")
            sent.push(read)
            const { CLAIMS, LETTERS, ALERTS, BELL } = read.sections
            const what = (ok: boolean) => (ok ? "saved" : "refused")
            return answer(200, { success: true, data: { matched: true, sections: {
                ...(CLAIMS && { claims: CLAIMS.ok ? what("claims" in readClaims(CLAIMS.items)) : "kept" }),
                ...Object.fromEntries(([["LETTERS", LETTERS], ["ALERTS", ALERTS], ["BELL", BELL]] as const).filter(([, section]) => section).map(([kind, section]) => [kind.toLowerCase(), section?.ok ? what("notices" in readNotices(kind, section.items)) : "kept"])),
            } } })
        }
        const run = readRunSent(json)
        if (!run) return refuse(400, "INVALID_BODY")
        runs.push(run)
        return answer(200, { success: true, data: { unfinished: run.failed.length, notMatched: 0 } })
    })
    const url = await new Promise<string>(resolve => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)))
    return { url, sent, runs, state, everything: () => raw, close: () => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() }) }
}
