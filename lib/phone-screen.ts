/**
 * The phone's whole screen (DESIGN.md §5.1; UI_PLAN.md §4.7): Nizmo drawn to
 * the screen's edges, in one colour, with its own controls clear of the clock
 * and the home bar.
 *
 * In two places only, which <html> says in data-screen, and the building
 * blocks' CSS goes by (components/ui/ui.css, The phone's whole screen):
 *
 * - "app": the Nizmo app (mobile/). The page passes behind the clock, under
 *   a light blur in the page's colour;
 * - "home": the site added to a phone's or a tablet's home screen. The page
 *   stops below the clock: an iPhone there writes the clock in white whenever
 *   the page passes behind it, which nobody could read in the light theme.
 *
 * A page in a browser's tab says neither, and is drawn as it always was.
 */

/**
 * Run in the page's head, before anything is drawn, so nothing moves after.
 * It can't be done by the server, which can't tell a tab from the home
 * screen, nor by React, which comes after the first paint. In plain
 * JavaScript, as it's sent as it's written here.
 *
 * - The viewport's "cover" is a second tag after Next's own, kept last as
 *   Next puts its own back while moving between pages: the last one wins.
 *   Changing Next's instead would have React add its own again, after it.
 * - What the phone draws over the page follows Nizmo's theme, not the
 *   phone's: the clock's ink in the app, and the bar behind it on the home
 *   screen. An app built before NizmoScreen goes without that part.
 */
export const PHONE_SCREEN_SCRIPT = `(() => {
  const root = document.documentElement
  const app = window.Capacitor
  const kind = app?.isNativePlatform?.() ? 'app'
    : navigator.standalone === true || (matchMedia('(display-mode: standalone)').matches && matchMedia('(pointer: coarse)').matches) ? 'home'
    : null
  if (!kind) return
  const meta = (name, content) => {
    const tag = document.createElement('meta')
    tag.name = name
    tag.content = content
    document.head.append(tag)
    return tag
  }
  const cover = meta('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
  const keepLast = () => {
    const tags = document.head.querySelectorAll('meta[name="viewport"]')
    if (tags[tags.length - 1] !== cover) document.head.append(cover)
  }
  let bar
  const paint = async () => {
    const colour = getComputedStyle(root).getPropertyValue('--page').trim()
    if (kind === 'home') {
      if (!colour) return
      if (bar?.isConnected) bar.content = colour
      else bar = meta('theme-color', colour)
      return
    }
    try {
      const { SystemBars, NizmoScreen } = app.Plugins ?? {}
      await SystemBars?.setStyle({ style: root.dataset.theme === 'dark' ? 'DARK' : 'LIGHT' })
      if (colour) await NizmoScreen?.setGround({ colour })
    } catch {}
  }
  const stamp = () => { if (root.dataset.screen !== kind) root.dataset.screen = kind }
  stamp()
  paint()
  new MutationObserver(keepLast).observe(document.head, { childList: true })
  new MutationObserver(changes => {
    stamp()
    if (changes.some(change => change.attributeName === 'data-theme')) paint()
  }).observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-screen'] })
  // Again once the page's styles are sure to be in.
  document.addEventListener('DOMContentLoaded', paint, { once: true })
  window.addEventListener('load', paint, { once: true })
})()`
