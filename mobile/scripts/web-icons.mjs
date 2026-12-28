// The website's own home screen icons, from the same mark as the app's
// (app/icon.svg), so adding the site to a phone's home screen shows the icon
// the app has. lib/app-manifest.ts names them; `npm run assets` writes them again
// after the mark changes.
import { fileURLToPath } from "node:url"

/** What a phone's browser asks for: which of the mark's variants, at what size, kept where. */
export const WEB_ICONS = [
    // iPhone and iPad: full bleed and with no transparency, as iOS rounds the
    // corners itself and paints anything see-through black.
    { variant: "fullBleed", size: 180, file: "app/apple-icon.png", opaque: true },
    // Android and computers, where the icon is drawn as it is.
    { variant: "rounded", size: 192, file: "public/icons/nizmo-192.png" },
    { variant: "rounded", size: 512, file: "public/icons/nizmo-512.png" },
    // Android's launchers cut this one to their own shape. The "N" stays
    // inside the middle 80% that every shape keeps.
    { variant: "fullBleed", size: 192, file: "public/icons/nizmo-maskable-192.png", opaque: true },
    { variant: "fullBleed", size: 512, file: "public/icons/nizmo-maskable-512.png", opaque: true },
    // The small one in Android's status bar, which takes its shape alone and colours it itself (public/sw.js).
    { variant: "foreground", size: 96, file: "public/icons/nizmo-badge-96.png" },
]

/** Draws them. `draw(svg, size)` gives a sharp image; `root` is the repository's folder, as a URL. */
export async function writeWebIcons(mark, draw, root) {
    for (const { variant, size, file, opaque } of WEB_ICONS) {
        const image = draw(mark[variant], size)
        await (opaque ? image.removeAlpha() : image).toFile(fileURLToPath(new URL(file, root)))
    }
}
