/*
 * Shows Nizmo's notifications while the site is closed, and opens the right
 * page on a tap (LATER_CHANGES_PLAN.md §7.76). What it's given is written by
 * lib/services/device-notice.service.ts (DeviceMessage). It keeps nothing and
 * answers no page's requests, so the site loads exactly as it does without it.
 */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))

self.addEventListener('push', event => {
    let message = {}
    try { message = event.data.json() } catch { /* Shown all the same: a browser takes the permission back from a site that shows nothing. */ }
    event.waitUntil(self.registration.showNotification(message.title || 'Nizmo', {
        body: message.body || '',
        lang: message.language || 'en',
        dir: message.language === 'ar' ? 'rtl' : 'ltr',
        icon: '/icons/nizmo-192.png',
        badge: '/icons/nizmo-badge-96.png',
        data: { page: message.page || '/', read: message.read || null, notices: message.notices || [] },
    }))
})

self.addEventListener('notificationclick', event => {
    event.notification.close()
    const { page, read, notices } = event.notification.data
    // One of the site's own pages, whatever it was given.
    const asked = new URL(page, self.location.origin)
    const address = asked.origin === self.location.origin ? asked.href : self.location.origin
    event.waitUntil(Promise.all([open(address), read && notices.length === 1 ? markRead(`${read}/${encodeURIComponent(notices[0])}`) : null]))
})

/** The tab already on that page, or a new one: never another tab moved from what's being written in it. */
async function open(address) {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const there = tabs.find(tab => tab.url === address)
    return there ? there.focus() : self.clients.openWindow(address)
}

/** As following it from the bell does. Left unread if it can't be: the bell still has it. */
const markRead = url => fetch(url, { method: 'PATCH' }).catch(() => undefined)
