import type { MetadataRoute } from "next"
import { APP_ICON_SHAPES, appIconHref, type AppIcon, type AppIconShape } from "@/lib/app-icon"

/**
 * What a phone or a computer takes when the site is installed from its
 * browser: the name under the icon, the icon Android cuts to its own shape,
 * and opening full screen. An iPhone takes its icon from the page itself
 * (lib/tab-icon.ts). Sent by app/manifest.webmanifest/route.ts.
 *
 * The `id` is one for everyone, Nizmo's and a company's alike: what's
 * installed already stays the same installed site, with its notifications.
 */
const MANIFEST_SHAPES = ["any-192", "any-512", "maskable-192", "maskable-512"] as const satisfies readonly AppIconShape[]

function manifest(name: string, src: (shape: AppIconShape) => string): MetadataRoute.Manifest {
    return {
        id: "/",
        name,
        short_name: name,
        // The proxy sends whoever is signed in on from here: staff to the
        // dashboard, a client to the portal, anyone else to sign in.
        start_url: "/",
        scope: "/",
        display: "standalone",
        icons: MANIFEST_SHAPES.map(shape => {
            const { size, purpose } = APP_ICON_SHAPES[shape]
            return { src: src(shape), sizes: `${size}x${size}`, type: "image/png", purpose }
        }),
    }
}

/** The Super Admin's. */
export const NIZMO_MANIFEST = manifest("Nizmo", shape => APP_ICON_SHAPES[shape].nizmo)

/** A company's, for its people and its clients: its name, and its icon, or Nizmo's where none can be drawn. */
export function companyManifest(name: string, icon: AppIcon | null): MetadataRoute.Manifest {
    return icon ? manifest(name, shape => appIconHref(shape, icon)) : manifest(name, shape => APP_ICON_SHAPES[shape].nizmo)
}
