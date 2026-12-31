/**
 * Lets the browser install the site (app/manifest.webmanifest/route.ts), on
 * the pages of someone signed in alone: the dashboard's and the client's
 * area's. Asked for with their session, as it's their company's. React puts
 * it in the page's head, and takes it out with the layout on the way back to
 * sign in.
 */
export function ManifestLink() {
    return <link rel="manifest" href="/manifest.webmanifest" crossOrigin="use-credentials" />
}
