import sharp from "sharp"
import { APP_ICON_LETTERS, APP_ICON_SHAPES, type AppIcon, type AppIconShape } from "@/lib/app-icon"
import { brandTokens } from "@/lib/brand-colour"
import { readImageHeader } from "@/lib/image-header"
import { supabase } from "@/lib/storage"
import { PLATE } from "@/lib/tab-icon"

/** How much of the icon's side the mark may take, whole whatever its shape. */
function room(shape: AppIconShape, width: number, height: number): number {
    // Every shape a launcher cuts keeps the middle circle, 80% across: the
    // mark's corners stay inside it.
    if (APP_ICON_SHAPES[shape].purpose === "maskable") return (0.78 * Math.max(width, height)) / Math.hypot(width, height)
    return 0.78
}

/** The letter's type size, of the icon's side: the tab's (lib/tab-icon.ts). */
const TYPE_SIZE = 0.625

function letterPath(letter: string, shape: AppIconShape, colour: string): string {
    const { size } = APP_ICON_SHAPES[shape]
    const [width, height, path] = APP_ICON_LETTERS[letter]
    // The tab's size, or smaller for a wide letter, such as ش.
    const scale = Math.min(TYPE_SIZE / 1000, room(shape, width, height) * 0.8 / Math.max(width, height)) * size
    return `<path fill="${colour}" transform="translate(${size / 2} ${size / 2}) scale(${scale})" d="${path}"/>`
}

/** Draws it as a PNG; null where there's no such logo, or it isn't a picture a logo may be. */
export async function drawAppIcon(icon: AppIcon, shape: AppIconShape): Promise<Buffer | null> {
    const { size, purpose } = APP_ICON_SHAPES[shape]
    const colours = "letter" in icon ? brandTokens(icon.brand).light : null
    const background = colours?.["--brand"] ?? PLATE
    const base = sharp(Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">`
        + `<rect width="${size}" height="${size}" rx="${purpose === "any" ? size / 4 : 0}" fill="${background}"/>`
        + ("letter" in icon ? letterPath(icon.letter, shape, colours!["--on-brand"]) : "")
        + "</svg>",
    ))
    if ("logo" in icon) {
        const { data } = await supabase.storage.from("app-assets").download(icon.logo)
        const bytes = data && Buffer.from(await data.arrayBuffer())
        const picture = bytes && readImageHeader(bytes)
        if (!picture) return null
        const side = Math.round(size * room(shape, picture.width, picture.height))
        // As a browser shows it: turned as a camera's photo says to be.
        base.composite([{ input: await sharp(bytes).rotate().resize(side, side, { fit: "inside" }).png().toBuffer() }])
    }
    // Only the one with its own round corners is see-through anywhere: an iPhone paints that black.
    return (purpose === "any" ? base : base.removeAlpha()).png().toBuffer()
}
