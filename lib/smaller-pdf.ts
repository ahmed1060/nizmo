import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, type PDFObject } from 'pdf-lib'
import type { PdfStays } from '@/lib/pdf-stays'

/**
 * A scanned PDF made smaller (LATER_CHANGES_PLAN.md §7.77, PR 4): the photos
 * its pages are made of are drawn again, smaller, and everything else in it
 * stays: its pages, text, links, forms and whatever is attached to it. It's
 * loaded only when a PDF is picked, since pdf-lib is half a megabyte.
 *
 * Null where it should go as it is: signed, since any change breaks a
 * signature; locked; not a scan; or anything in it that isn't understood.
 */

/** The longer side of an A4 page's photo: some 170 dots an inch, which its small print needs. */
export const PDF_PHOTO_EDGE = 2000
/** An A4 page's longer side, in a PDF's own units, 72 to an inch. */
const A4 = 842
export const PDF_PHOTO_QUALITY = 0.75

/** Draws a JPEG again: its bytes and size, or null where it can't. */
export type DrawJpeg = (jpeg: Uint8Array, edge: number, quality: number) => Promise<{ bytes: Uint8Array; width: number; height: number } | null>

const name = (value: string) => PDFName.of(value)

/** Signed, or locked: said in plain bytes, as a signature's range has to be. */
export function signedOrLocked(bytes: Uint8Array): boolean {
    const text = new TextDecoder('latin1').decode(bytes)
    return /\/ByteRange\b|\/Encrypt\b/.test(text)
}

/**
 * A JPEG without what a camera wrote in it, nor its own colour profile. A PDF's
 * reader draws a page's photo as it lies, in the colours the PDF gives it,
 * where a browser would turn it, and change its colours to the screen's.
 */
export function bareJpeg(jpeg: Uint8Array): Uint8Array {
    if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg
    const kept: Uint8Array[] = [jpeg.subarray(0, 2)]
    let at = 2
    while (at + 4 <= jpeg.length && jpeg[at] === 0xff && jpeg[at + 1] !== 0xda) {
        const end = at + 2 + (jpeg[at + 2] << 8 | jpeg[at + 3])
        if (end > jpeg.length || end < at + 4) return jpeg
        if (jpeg[at + 1] !== 0xe1 && jpeg[at + 1] !== 0xe2) kept.push(jpeg.subarray(at, end))
        at = end
    }
    kept.push(jpeg.subarray(at))
    const out = new Uint8Array(kept.reduce((sum, part) => sum + part.length, 0))
    let to = 0
    for (const part of kept) { out.set(part, to); to += part.length }
    return out
}

const isPhoto = (object: PDFObject): object is PDFRawStream =>
    object instanceof PDFRawStream && object.dict.lookup(name('Subtype')) === name('Image')

/**
 * Why a page's photo is left as it is, or null for one that can be drawn again
 * and look the same: a plain RGB JPEG, whose colours are read as they were, or
 * a plain grey one. What's drawn is always RGB, so a grey one with a profile of
 * its own, which that wouldn't fit, goes as it is.
 */
function photoStays({ dict }: PDFRawStream, pdf: PDFDocument): PdfStays | null {
    const look = (key: string) => dict.lookup(name(key))
    const filter = look('Filter')
    const filters = filter instanceof PDFArray ? filter.asArray().map((_, i) => filter.lookup(i)) : filter ? [filter] : []
    const kind = filters[filters.length - 1]
    if (kind === name('JPXDecode')) return 'jpeg_2000'
    if (kind !== name('DCTDecode')) {
        const bits = look('BitsPerComponent')
        const oneBit = kind === name('CCITTFaxDecode') || kind === name('JBIG2Decode') || dict.has(name('ImageMask')) || (bits instanceof PDFNumber && bits.asNumber() === 1)
        return oneBit ? 'black_white' : 'lossless'
    }
    // Kept as red, green and blue, said only here, outside the photo, where a browser wouldn't see it.
    const parms = look('DecodeParms')
    const said = parms instanceof PDFArray ? parms.lookup(filters.length - 1) : parms
    const turned = said instanceof PDFDict ? said.lookup(name('ColorTransform')) : null
    if (turned instanceof PDFNumber && turned.asNumber() === 0) return 'colours'
    const colours = coloursStay(look('ColorSpace'), pdf)
    if (colours) return colours
    // See-through, cut out by a colour, or its colours turned round, as a printer's four often are.
    if (['SMask', 'Mask', 'Decode', 'ImageMask', 'SMaskInData'].some(key => dict.has(name(key)))) return 'see_through'
    return filters.length > 1 ? 'packed' : null
}

function coloursStay(space: PDFObject | undefined, pdf: PDFDocument): PdfStays | null {
    if (space === name('DeviceRGB') || space === name('DeviceGray')) return null
    if (!(space instanceof PDFArray)) return 'colours'
    const kind = space.lookup(0)
    if (kind === name('CalRGB')) return null
    if (kind === name('CalGray')) return 'grey'
    if (kind !== name('ICCBased')) return 'colours'
    // By how many colours it has: three, never grey's one or a printer's four.
    const profile = pdf.context.lookup(space.get(1))
    const colours = profile instanceof PDFRawStream ? profile.dict.lookup(name('N')) : null
    const count = colours instanceof PDFNumber ? colours.asNumber() : 0
    return count === 3 ? null : count === 1 ? 'grey' : 'colours'
}

/** How see-through another photo is: grey, as a page's own may be, but it has to stay grey. */
const masksIn = (objects: [PDFRef, PDFObject][]) => new Set(objects.flatMap(([, object]) => {
    const mask = object instanceof PDFRawStream ? object.dict.get(name('SMask')) : null
    return mask instanceof PDFRef ? [mask] : []
}))

/** A signature's field or its value, wherever it is, for one kept in a packed part of the file. */
const isSignature = (object: PDFObject) => object instanceof PDFDict
    && (object.get(name('FT')) === name('Sig') || object.get(name('Type')) === name('Sig') || object.has(name('ByteRange')))

/**
 * The longer side to draw one at. A page larger than A4, such as a drawing's,
 * keeps as many dots to an inch as an A4 one. Many scanning apps give a page
 * a unit for each of its photo's dots, which says nothing of its real size.
 */
export function pagePhotoEdge(photo: number, page: number): number {
    return photo / page < 1.5 ? PDF_PHOTO_EDGE : Math.round(PDF_PHOTO_EDGE * Math.max(1, page / A4))
}

const pageSizes = (pdf: PDFDocument) => pdf.getPages().map(page => `${Math.round(page.getWidth())}x${Math.round(page.getHeight())}@${page.getRotation().angle}`).join(' ')

/** What a PDF becomes, or why it stays as it is. */
export type TriedPdf = { smaller: Uint8Array } | { stays: PdfStays }

export async function tryPdf(bytes: Uint8Array, draw: DrawJpeg): Promise<TriedPdf> {
    if (signedOrLocked(bytes)) return { stays: 'signed' }
    const open = (from: Uint8Array) => PDFDocument.load(from, { updateMetadata: false, throwOnInvalidObject: true })
    const pdf = await open(bytes)
    const objects: [PDFRef, PDFObject][] = pdf.context.enumerateIndirectObjects()
    if (objects.some(([, object]) => isSignature(object))) return { stays: 'signed' }
    const longest = Math.max(1, ...pdf.getPages().map(page => Math.max(page.getWidth(), page.getHeight())))
    const sideOf = (dict: PDFDict, key: string) => { const side = dict.lookup(name(key)); return side instanceof PDFNumber ? side.asNumber() : 0 }
    const masks = masksIn(objects)
    // How much of the file each reason holds: all of it that isn't a photo is its text.
    const held = new Map<PdfStays, number>([['text', bytes.length]])
    const holds = (why: PdfStays, size: number) => {
        held.set(why, (held.get(why) ?? 0) + size)
        held.set('text', held.get('text')! - size)
    }
    let changed = 0
    for (const [ref, object] of objects) {
        if (!isPhoto(object)) continue
        const stays = masks.has(ref) ? 'see_through' : photoStays(object, pdf)
        holds(stays ?? 'small', object.contents.length)
        if (stays) continue
        const edge = pagePhotoEdge(Math.max(sideOf(object.dict, 'Width'), sideOf(object.dict, 'Height')), longest)
        const drawn = await draw(bareJpeg(object.contents), edge, PDF_PHOTO_QUALITY)
        if (!drawn || drawn.bytes.length > object.contents.length * 0.9) continue
        const dict = object.dict.clone(pdf.context)
        dict.set(name('Width'), PDFNumber.of(drawn.width))
        dict.set(name('Height'), PDFNumber.of(drawn.height))
        dict.set(name('BitsPerComponent'), PDFNumber.of(8))
        if (dict.lookup(name('ColorSpace')) === name('DeviceGray')) dict.set(name('ColorSpace'), name('DeviceRGB'))
        dict.set(name('Filter'), name('DCTDecode'))
        dict.set(name('Length'), PDFNumber.of(drawn.bytes.length))
        dict.delete(name('DecodeParms'))
        pdf.context.assign(ref, PDFRawStream.of(dict, drawn.bytes))
        changed++
    }
    const most = [...held].reduce((a, b) => b[1] > a[1] ? b : a)[0]
    if (!changed) return { stays: most }
    const before = pageSizes(pdf)
    const smaller = await pdf.save({ addDefaultPage: false, updateFieldAppearances: false })
    if (smaller.length > bytes.length * 0.9) return { stays: most }
    // Opened again, it has the same pages: otherwise the one there was is sent.
    return pageSizes(await open(smaller)) === before ? { smaller } : { stays: 'not_understood' }
}

export async function smallerPdf(bytes: Uint8Array, draw: DrawJpeg): Promise<Uint8Array | null> {
    const tried = await tryPdf(bytes, draw)
    return 'smaller' in tried ? tried.smaller : null
}
