import type { MetadataRoute } from 'next'

/**
 * What a phone shows when Nizmo is added to its home screen: the name under
 * the icon, the icon Android cuts to its own shape, and opening full screen.
 * iPhone takes its icon from app/apple-icon.png. Next serves this at
 * /manifest.webmanifest and links it from every page.
 *
 * The icons are drawn from app/icon.svg (mobile/scripts/web-icons.mjs).
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Nizmo',
    short_name: 'Nizmo',
    // The proxy sends whoever is signed in on from here: staff to the
    // dashboard, a client to the portal, anyone else to sign in.
    start_url: '/',
    scope: '/',
    display: 'standalone',
    // Behind the icon while it opens: the site's own light background.
    background_color: '#f4f5fb',
    icons: [
      { src: '/icons/nizmo-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/nizmo-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/nizmo-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: '/icons/nizmo-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
