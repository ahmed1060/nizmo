import type { Metadata } from "next"
import { firstLetter } from "@/components/ui/Avatar"
import { appIconHref, type AppIcon } from "@/lib/app-icon"
import { brandTokens } from "@/lib/brand-colour"
import { readImageHeader } from "@/lib/image-header"

/**
 * The icon in the browser's tab (THIRD_CHANGES_PLAN.md §1.3): Nizmo's, or the
 * signed-in person's company's mark as the side bar draws it (CompanyMark in
 * components/ui/Avatar.tsx), its logo whole on its light plate, or else the
 * first letter of its name on its brand colour.
 */
type Icons = Exclude<Metadata["icons"], null | undefined | string | URL | unknown[]>

/**
 * Nizmo's: on the sign-in page, the privacy policy and the terms, and for the
 * Super Admin. Named here rather than left to Next.js, which would put
 * app/favicon.ico before a company's own on every page: that file is in
 * public/, where a browser asks for it by itself too.
 */
export const NIZMO_ICONS = {
    icon: [
        // An older Safari's, which draws no SVG here.
        { url: "/favicon.ico", sizes: "48x48", type: "image/x-icon" },
        { url: "/icon.svg", sizes: "any", type: "image/svg+xml" },
    ],
    apple: [{ url: "/apple-icon.png", sizes: "180x180", type: "image/png" }],
} satisfies Icons

/** On a logo's own address (lib/stored-files.ts): asks for it as the tab draws it, on its plate. */
export const TAB_ICON_QUERY = "tab-icon"

/** A company's, from its name in the page's language, where the page opens its logo, its brand colour, and the icon it has on a home screen (lib/app-icon.ts). */
export function companyIcons({ name, logoHref, brand, app }: { name: string; logoHref: string | null; brand: string; app: AppIcon | null }): Icons {
    return {
        icon: logoHref
            ? [
                { url: logoHref, sizes: "32x32" },
                { url: `${logoHref}?${TAB_ICON_QUERY}`, sizes: "any", type: "image/svg+xml" },
            ]
            : [{ url: `data:image/svg+xml,${encodeURIComponent(letterIcon(name, brand))}`, sizes: "any", type: "image/svg+xml" }],
        apple: app ? [{ url: appIconHref("apple-180", app), sizes: "180x180", type: "image/png" }] : NIZMO_ICONS.apple,
    }
}

const svg = (inside: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${inside}</svg>`

const ESCAPED: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" }

function letterIcon(name: string, brand: string): string {
    const colours = brandTokens(brand).light
    const letter = firstLetter(name).replace(/[&<>]/g, ch => ESCAPED[ch])
    return svg(`<rect width="32" height="32" rx="8" fill="${colours["--brand"]}"/>`
        + `<text x="16" y="17" fill="${colours["--on-brand"]}" font-family="Arial, Tahoma, sans-serif" font-size="20" font-weight="600" text-anchor="middle" dominant-baseline="central">${letter}</text>`)
}

/** --logo-plate (app/globals.css): the same in both themes. */
export const PLATE = "#f4f6fa"

/**
 * A stored logo on its plate, whole whatever its shape, or null for what isn't
 * a picture a logo may be. The picture is in it, since a browser loads nothing
 * else for a tab's icon.
 */
export function logoOnPlate(bytes: Buffer): string | null {
    const picture = readImageHeader(bytes)
    if (!picture) return null
    return svg(`<rect width="32" height="32" rx="8" fill="${PLATE}"/>`
        + `<image x="2" y="2" width="28" height="28" href="data:image/${picture.format};base64,${bytes.toString("base64")}"/>`)
}
