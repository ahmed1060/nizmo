/**
 * What stands in an audit entry in place of a value its reader isn't shown,
 * said in their language when it's drawn (lib/audit-details.ts). Kept apart so
 * the page doesn't bundle the rules that put them there (lib/company-audit.ts).
 */

/** A secret, as its writer hides it (lib/redact.ts), or a value this reader may not see: "Hidden". */
export const HIDDEN = "[REDACTED]"
/** Someone at Nizmo, whose name and email a company isn't told (the owner, 31 December). */
export const BY_NIZMO = "[NIZMO]"
/** What has been deleted since, whose name isn't kept. */
export const GONE = "[GONE]"
