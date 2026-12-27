import { fileKind, shownFileName } from '@/lib/file-kind'
import type { PdfStays } from '@/lib/pdf-stays'
import type { TranslationKey } from '@/lib/translations'

/**
 * Photos and scanned PDFs made smaller in the browser before they're uploaded
 * (LATER_CHANGES_PLAN.md §7.77, PRs 3 and 4): a phone's photo of 2 to 4 MB
 * comes to some hundreds of KB with small print still readable, and a scan's
 * pages the same way (lib/smaller-pdf.ts). Every place that
 * uploads sends what `smallerFile` gives; the picker starts it as a file is
 * picked, so it's mostly done by the time the form is sent. It never stands
 * in the way of an upload: whatever goes wrong, the file goes as it is, or,
 * where that's more than the upload route takes, `fileToSend` says why not.
 */

/** The largest file the upload route takes (app/api/upload/route.ts). */
export const UPLOAD_MAX_BYTES = 4 * 1024 * 1024

/** The largest photo that can be picked, since it's made smaller before it's sent. */
export const PHOTO_PICK_MAX_BYTES = 10 * 1024 * 1024

/** The longer side of a photo that's kept: an A4 page's small print stays readable. */
export const PHOTO_EDGE = 2400

/** A person's own photo, drawn at 96px at most. */
export const PROFILE_PHOTO_EDGE = 800

const QUALITY = 0.8
/** One this small is mostly a photo made smaller already, by a chat app or by this. */
const SMALL_ENOUGH = 300 * 1024
/** Past this, a photo goes as it is rather than hold up whoever's sending it. */
const PATIENCE_MS = 20_000

/** A photo this makes smaller. A GIF may move, so it goes as it is. */
const canShrink = (file: { name: string }) => fileKind(file.name) === 'photo' && !/\.gif$/i.test(file.name)

const isPdf = (file: { name: string }) => fileKind(file.name) === 'pdf'

/** The largest size a picked file may have. */
export const pickMaxBytes = (file: { name: string }): number => canShrink(file) ? PHOTO_PICK_MAX_BYTES : UPLOAD_MAX_BYTES

/** What a message says that limit is: "10", or «١٠». */
export function pickMaxText(file: { name: string }, locale: string): string {
    return (pickMaxBytes(file) / 1024 / 1024).toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB')
}

/** The size a photo is drawn at: its longer side at most `edge`, never larger than it was. */
export function drawnSize(width: number, height: number, edge: number): { width: number; height: number } {
    const by = Math.min(1, edge / Math.max(width, height))
    return { width: Math.max(1, Math.round(width * by)), height: Math.max(1, Math.round(height * by)) }
}

/** Whether the smaller one is worth having: a tenth smaller at least, or any smaller where the photo is too large to send. */
export function worthIt(before: number, after: number): boolean {
    return before > UPLOAD_MAX_BYTES ? after < before : after <= before * 0.9
}

const bytesOf = async (file: Blob, from: number, length: number) => new Uint8Array(await file.slice(from, from + length).arrayBuffer())
const textOf = (bytes: Uint8Array) => String.fromCharCode(...bytes)

/** Whether this is a moving PNG or WebP, which would keep only its first picture. */
export async function moves(file: Blob): Promise<boolean> {
    const head = await bytesOf(file, 0, 21)
    const text = textOf(head)
    if (text.startsWith('RIFF') && text.slice(8, 16) === 'WEBPVP8X') return (head[20] & 0x02) !== 0
    if (!text.startsWith('\x89PNG')) return false
    // A PNG's parts, one after another: a moving one says so before its first picture, however much is written before that.
    for (let at = 8; at + 8 <= file.size;) {
        const part = await bytesOf(file, at, 8)
        const kind = textOf(part.subarray(4))
        if (kind === 'acTL') return true
        if (kind === 'IDAT' || kind === 'IEND') return false
        // Its length, its kind, what's in it, and its check.
        at += 12 + new DataView(part.buffer).getUint32(0)
    }
    return false
}

async function opened(file: Blob): Promise<{ picture: CanvasImageSource; width: number; height: number; done: () => void }> {
    try {
        // Upright, whichever way the phone was held.
        const picture = await createImageBitmap(file, { imageOrientation: 'from-image' })
        return { picture, width: picture.width, height: picture.height, done: () => picture.close() }
    } catch {
        // A browser without it, or that can't read this kind through it: as a page draws one.
        const url = URL.createObjectURL(file)
        try {
            const picture = new Image()
            picture.src = url
            await picture.decode()
            return { picture, width: picture.naturalWidth, height: picture.naturalHeight, done: () => URL.revokeObjectURL(url) }
        } catch (error) {
            URL.revokeObjectURL(url)
            throw error
        }
    }
}

const canvasOf = (width: number, height: number) => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const pen = canvas.getContext('2d')
    if (!pen) throw new Error('no canvas')
    pen.imageSmoothingQuality = 'high'
    return { canvas, pen }
}

/** Whether anything shows through it, looked for on a small copy. */
function seeThrough(picture: CanvasImageSource, width: number, height: number): boolean {
    const small = drawnSize(width, height, 200)
    const { pen } = canvasOf(small.width, small.height)
    pen.drawImage(picture, 0, 0, small.width, small.height)
    const { data } = pen.getImageData(0, 0, small.width, small.height)
    for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return true
    return false
}

/** Drawn on white with its longer side at most `edge`, as a JPEG. */
async function drawnJpeg(picture: CanvasImageSource, width: number, height: number, edge: number, quality: number) {
    const size = drawnSize(width, height, edge)
    const { canvas, pen } = canvasOf(size.width, size.height)
    pen.fillStyle = '#fff'
    pen.fillRect(0, 0, size.width, size.height)
    pen.drawImage(picture, 0, 0, size.width, size.height)
    const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
    // Lets a phone have its memory back before the next one.
    canvas.width = canvas.height = 0
    return jpeg?.type === 'image/jpeg' ? { jpeg, ...size } : null
}

/** A PDF page's photo drawn again, for lib/smaller-pdf.ts. */
async function drawnPage(page: Uint8Array, edge: number, quality: number) {
    const { picture, width, height, done } = await opened(new Blob([page as BlobPart], { type: 'image/jpeg' }))
    try {
        const drawn = width && height ? await drawnJpeg(picture, width, height, edge, quality) : null
        return drawn && { bytes: new Uint8Array(await drawn.jpeg.arrayBuffer()), width: drawn.width, height: drawn.height }
    } finally {
        done()
    }
}

async function shrinkPdf(file: File): Promise<File> {
    const { smallerPdf } = await import('@/lib/smaller-pdf')
    const smaller = await smallerPdf(new Uint8Array(await file.arrayBuffer()), drawnPage)
    return smaller ? new File([smaller as BlobPart], file.name, { type: 'application/pdf', lastModified: file.lastModified }) : file
}

/** Why `smallerFile` would leave a PDF as it is, or null where it would be made smaller. */
export async function pdfStays(file: File): Promise<PdfStays | null> {
    const { tryPdf } = await import('@/lib/smaller-pdf')
    const bytes = new Uint8Array(await file.arrayBuffer())
    return Promise.race([
        tryPdf(bytes, drawnPage).then(tried => 'stays' in tried ? tried.stays : null, () => 'not_understood' as const),
        new Promise<PdfStays>(resolve => setTimeout(() => resolve('slow'), PATIENCE_MS)),
    ])
}

async function shrink(file: File, edge: number): Promise<File> {
    if (file.size <= SMALL_ENOUGH) return file
    if (isPdf(file)) return shrinkPdf(file)
    const jpeg = /\.jpe?g$/i.test(file.name)
    if (!jpeg && await moves(file)) return file
    const { picture, width, height, done } = await opened(file)
    try {
        if (!width || !height) return file
        // A logo or a stamp with nothing behind it stays so, where it can be sent as it is.
        if (!jpeg && file.size <= UPLOAD_MAX_BYTES && seeThrough(picture, width, height)) return file
        const smaller = await drawnJpeg(picture, width, height, edge, QUALITY)
        if (!smaller || !worthIt(file.size, smaller.jpeg.size)) return file
        return new File([smaller.jpeg], file.name.replace(/\.[a-z0-9]+$/i, '') + '.jpg', { type: 'image/jpeg', lastModified: file.lastModified })
    } finally {
        done()
    }
}

const made = new WeakMap<File, Promise<File>>()
let last: Promise<unknown> = Promise.resolve()

/**
 * What to upload for a picked file: a photo or a scanned PDF made smaller, or
 * the file itself where it's another kind, small enough already or couldn't be read. Each is
 * done once, however often it's asked for, and one at a time, since a phone's
 * photo takes some 50 MB of memory while it's drawn.
 */
export function smallerFile(file: File, edge: number = PHOTO_EDGE): Promise<File> {
    if (!(canShrink(file) || isPdf(file)) || file.size > PHOTO_PICK_MAX_BYTES) return Promise.resolve(file)
    const before = made.get(file)
    if (before) return before
    const making = last.then(() => Promise.race([
        shrink(file, edge),
        new Promise<File>(resolve => setTimeout(() => resolve(file), PATIENCE_MS)),
    ])).catch(() => file)
    last = making
    made.set(file, making)
    return making
}

/** Why what's made of a picked file can't be uploaded, in words, or null: a photo that couldn't be made smaller, or a file larger than its kind may be. */
export function sendProblem(picked: File, sent: File, t: (key: TranslationKey) => string, locale: string): string | null {
    if (sent.size <= UPLOAD_MAX_BYTES) return null
    const said = canShrink(picked) && picked.size <= PHOTO_PICK_MAX_BYTES ? t('photo_not_smaller') : t('records_file_too_large')
    return said.replace('{name}', shownFileName(picked.name)).replace('{max}', pickMaxText(picked, locale))
}

/** `smallerFile`, for a form that shows what's thrown: refused here, since the server's own answer to one this large isn't in words. */
export async function fileToSend(file: File, t: (key: TranslationKey) => string, locale: string): Promise<File> {
    const sent = await smallerFile(file)
    const problem = sendProblem(file, sent, t, locale)
    if (problem) throw new Error(problem)
    return sent
}
