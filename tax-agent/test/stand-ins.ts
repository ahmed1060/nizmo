import type { Protector } from "../src/protect"

/** Windows' protection, stood in for where there's no Windows: not one, only seen to be used. */
export const standInProtector: Protector = { seal: secret => Buffer.from(secret.map(byte => byte ^ 0x5a)), open: sealed => Buffer.from(sealed.map(byte => byte ^ 0x5a)) }
