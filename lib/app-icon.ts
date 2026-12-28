import { createHmac, timingSafeEqual } from "node:crypto"
import { firstLetter } from "@/components/ui/Avatar"
import letters from "@/lib/app-icon-letters.json"

/**
 * A company's icon once the site is installed from its browser
 * (THIRD_CHANGES_PLAN.md §1.4): the side bar's mark as a square picture, its
 * logo on the light plate, or else the first letter of its name on its brand
 * colour. Drawn by lib/app-icon-draw.ts, at app/api/app-icon.
 *
 * Its address says what to draw and is signed, and opens with no session: a
 * phone may ask for the icon outside the page, without the person's cookies,
 * or when they're signed out. It can't be made up or changed, only had from a page of someone signed in,
 * and it opens nothing but this small picture; the logo's file itself is still
 * sent only to who may see it (lib/stored-files.ts). A new logo, name or
 * colour is a new address.
 */
export type AppIcon = { logo: string } | { letter: string; brand: string }

export const APP_ICON_ROUTE = "/api/app-icon/"

/** What's asked for: its size, how a phone uses it, and Nizmo's own of the same. */
export const APP_ICON_SHAPES = {
    /** iPhone and iPad, which round the corners themselves. */
    "apple-180": { size: 180, purpose: undefined, nizmo: "/apple-icon.png" },
    /** Drawn as it is, with its own round corners. */
    "any-192": { size: 192, purpose: "any", nizmo: "/icons/nizmo-192.png" },
    "any-512": { size: 512, purpose: "any", nizmo: "/icons/nizmo-512.png" },
    /** Android's launchers cut it to their own shape. */
    "maskable-192": { size: 192, purpose: "maskable", nizmo: "/icons/nizmo-maskable-192.png" },
    "maskable-512": { size: 512, purpose: "maskable", nizmo: "/icons/nizmo-maskable-512.png" },
} as const

export type AppIconShape = keyof typeof APP_ICON_SHAPES

export const isAppIconShape = (shape: string): shape is AppIconShape => Object.hasOwn(APP_ICON_SHAPES, shape)

/** The letters there's an outline of (scripts/app-icon-letters.py): the width, the height and the path of each. */
export const APP_ICON_LETTERS = letters as unknown as Record<string, [width: number, height: number, path: string]>

/** What to draw for a company, from its name in the page's language; null for a letter there's no outline of. */
export function appIconOf({ name, logoPath, brand }: { name: string; logoPath: string | null; brand: string }): AppIcon | null {
    if (logoPath) return { logo: logoPath }
    const first = firstLetter(name)
    // One with an accent, as É, is drawn without it.
    const letter = [first, first.normalize("NFD")[0]].find(ch => ch && Object.hasOwn(APP_ICON_LETTERS, ch))
    return letter ? { letter, brand } : null
}

const signed = (what: string) => createHmac("sha256", process.env.NEXTAUTH_SECRET!).update(`app-icon.${what}`).digest()

export function appIconHref(shape: AppIconShape, icon: AppIcon): string {
    const what = Buffer.from(JSON.stringify(icon)).toString("base64url")
    return `${APP_ICON_ROUTE}${shape}/${what}.${signed(what).toString("base64url")}`
}

/** What a signed address asks to be drawn, or null for any other. */
export function readAppIcon(address: string): AppIcon | null {
    const [what, signature, ...more] = address.split(".")
    if (!what || !signature || more.length) return null
    const given = Buffer.from(signature, "base64url")
    const right = signed(what)
    if (given.length !== right.length || !timingSafeEqual(given, right)) return null
    return JSON.parse(Buffer.from(what, "base64url").toString()) as AppIcon
}
