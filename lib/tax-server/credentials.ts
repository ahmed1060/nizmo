import { bearerToken, newAgentToken } from "@/lib/attendance/agent-credentials"

/**
 * The tax server's token (TAX_SERVER_PLAN.md): made and kept as a
 * fingerprint agent's is, with a prefix of its own, so neither program's is
 * taken where the other's is asked for.
 */
const TAX_SERVER_TOKEN_PREFIX = "mkt_"

export const newTaxServerToken = () => newAgentToken(TAX_SERVER_TOKEN_PREFIX)
export const taxServerToken = (header: string | null) => bearerToken(header, TAX_SERVER_TOKEN_PREFIX)
