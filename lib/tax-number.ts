/**
 * A client's number on the tax portal, رقم التسجيل الضريبي
 * (TAX_SERVER_PLAN.md): how the office's tax server says whose data it sends.
 */

/** Longer than any tax number, with room for dashes and spaces between its digits. */
export const TAX_NUMBER_MAX = 40
const MOST_DIGITS = 20

/** The number as it's kept: as it was typed, its digits in Latin ones. */
export function taxNumberTyped(typed: string): string {
    return typed.trim()
        .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
        .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0))
}

/**
 * What two tax numbers are compared by: the digits alone, without the zeros
 * at the start, which the portal writes in some places and not in others.
 * Null where it can't be a tax number.
 */
export function taxNumberKey(typed: string): string | null {
    const bare = taxNumberTyped(typed).replace(/[\s\-/.]/g, "")
    if (!/^[0-9]+$/.test(bare) || bare.length > MOST_DIGITS) return null
    return bare.replace(/^0+/, "") || null
}
