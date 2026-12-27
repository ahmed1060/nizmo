import type { ClientRead } from "../src/portal"
import type { Protector } from "../src/protect"
import type { Login } from "../src/vault"

/** Windows' protection, stood in for where there's no Windows: not one, only seen to be used. */
export const standInProtector: Protector = { seal: secret => Buffer.from(secret.map(byte => byte ^ 0x5a)), open: sealed => Buffer.from(sealed.map(byte => byte ^ 0x5a)) }

const empty = { ok: true as const, items: [] }
/** What the portal shows for a made-up client: nothing, but for what the test says. */
export const read = (login: Login, over: Partial<ClientRead["sections"]> = {}): ClientRead => ({ taxNumber: login.taxNumber, name: `Client ${login.taxNumber}`, sections: { claims: empty, letters: empty, alerts: empty, bell: empty, ...over } })
