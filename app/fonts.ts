import localFont from 'next/font/local'
import './typefaces/typefaces.css'

/**
 * The typefaces, kept in the repository (app/typefaces) and served from this
 * site, defined once for every page that draws its own <html>: the root
 * layout, and the screen when the app itself broke (app/global-error.tsx),
 * which Next draws without it. A font definitions file, as Next's docs have
 * it: each call is a font of its own, so the same one is loaded once and
 * imported where needed.
 *
 * Before, next/font/google downloaded them from Google on every build, and a
 * build failed when Google didn't answer: production's did twice on 27
 * December 2026, both at Noto Sans Arabic. The files are the ones it
 * downloaded, so the pages look the same.
 *
 * And before that, globals.css @imported them from Google Fonts: a stylesheet
 * that blocked the first paint of every page (about 0.8 s on a phone) before
 * the fonts themselves could even be asked for, and that the CSP's style-src
 * didn't allow.
 *
 * Here are the two files every page needs, basic Latin, which next/font
 * preloads. A unicode-range is a whole call's, so the other scripts' files are
 * in typefaces.css, as "… Extended", with the "… Fallback" that text is drawn
 * in until a font arrives. Next's own fallback (adjustFontFallback) would come
 * before the Extended one, and Arial would take its letters.
 *
 * Noto Sans Arabic is all in typefaces.css: it isn't preloaded, as only the
 * building blocks use it so far (DESIGN.md §3.1), and an English page would
 * fetch it for nothing. The browser asks for it the first time Arabic text
 * needs it.
 */
const outfit = localFont({
    src: './typefaces/outfit/latin.woff2',
    weight: '300 700',
    style: 'normal',
    display: 'swap',
    declarations: [{ prop: 'unicode-range', value: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' }],
    adjustFontFallback: false,
    fallback: ['Outfit Extended', 'Outfit Fallback'],
    variable: '--font-outfit',
})
const inter = localFont({
    src: './typefaces/inter/latin.woff2',
    weight: '300 600',
    style: 'normal',
    display: 'swap',
    declarations: [{ prop: 'unicode-range', value: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' }],
    adjustFontFallback: false,
    fallback: ['Inter Extended', 'Inter Fallback'],
    variable: '--font-inter',
})

/** The two as CSS variables, for <html>'s class (globals.css reads them, and has Noto Sans Arabic's). */
export const fontVariables = `${outfit.variable} ${inter.variable}`
