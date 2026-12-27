import { inflateRawSync } from "node:zlib"

/**
 * The first sheet of an `.xlsx` file as the text its cells show: enough of
 * the format for a table of clients' logins, so a file full of passwords is
 * read by nothing but this program. An .xlsx is a zip of XML files.
 */

export class XlsxError extends Error {}

/** As large as any one file inside may unpack to. */
const MOST = 50 * 1024 * 1024

/** The files a zip holds, by its own list at its end. */
function unzip(zip: Buffer): (name: string) => string | null {
    const wrong = () => new XlsxError("This isn't an Excel .xlsx file.")
    const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
    if (end < 0 || end + 22 > zip.length) throw wrong()
    const files = new Map<string, () => string>()
    let at = zip.readUInt32LE(end + 16)
    for (let left = zip.readUInt16LE(end + 10); left > 0; left--) {
        if (at + 46 > zip.length || zip.readUInt32LE(at) !== 0x02014b50) throw wrong()
        const method = zip.readUInt16LE(at + 10), size = zip.readUInt32LE(at + 20), start = zip.readUInt32LE(at + 42)
        const nameLength = zip.readUInt16LE(at + 28)
        const name = zip.toString("utf8", at + 46, at + 46 + nameLength)
        files.set(name.replace(/^\//, ""), () => {
            if (start + 30 > zip.length) throw wrong()
            const from = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28)
            const packed = zip.subarray(from, from + size)
            if (method === 0) return packed.toString("utf8")
            if (method !== 8) throw wrong()
            try {
                return inflateRawSync(packed, { maxOutputLength: MOST }).toString("utf8")
            } catch {
                throw wrong()
            }
        })
        at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
    }
    return name => files.get(name)?.() ?? null
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" }
const unescape = (xml: string) => xml
    .replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (hex || dec ? String.fromCodePoint(parseInt(hex ?? dec, hex ? 16 : 10)) : NAMED[name] ?? all))
    // Excel's own way of writing a character XML can't hold.
    .replace(/_x([0-9a-f]{4})_/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
const attribute = (tag: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)?.[1]
/** The words of a text that may be in pieces, its reading aid left out. */
const textOf = (xml: string) => [...xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, "").matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map(match => unescape(match[1])).join("")
const all = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${tag}\\b((?:[^>"]|"[^"]*")*?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${tag}>)`, "g"))].map(match => ({ tag: match[1], inside: match[2] ?? "" }))

/** For each cell style, how many digits it always shows: "000000000" shows a number's zeros at its start. */
function zerosOf(styles: string | null): number[] {
    if (!styles) return []
    const formats = new Map(all(styles, "numFmt").map(({ tag }) => [attribute(tag, "numFmtId"), unescape(attribute(tag, "formatCode") ?? "")]))
    const cells = all(styles, "cellXfs")[0]?.inside ?? ""
    return all(cells, "xf").map(({ tag }) => {
        const format = formats.get(attribute(tag, "numFmtId")) ?? ""
        return /^0+$/.test(format) ? format.length : 0
    })
}

/** A sheet's rows, each with its line and its first cells' text. */
export type SheetRow = { line: number; cells: string[] }

export function firstSheet(file: Buffer): SheetRow[] {
    const read = unzip(file)
    const book = read("xl/workbook.xml")
    const id = book && all(book, "sheet").map(({ tag }) => attribute(tag, "r:id"))[0]
    const target = id && all(read("xl/_rels/workbook.xml.rels") ?? "", "Relationship").map(({ tag }) => tag).find(tag => attribute(tag, "Id") === id)
    const path = target && attribute(target, "Target")
    const sheet = path && read(path.startsWith("/") ? path.slice(1) : `xl/${path.replace(/^\.\//, "")}`)
    if (!sheet) throw new XlsxError("This isn't an Excel .xlsx file.")
    const shared = all(read("xl/sharedStrings.xml") ?? "", "si").map(({ inside }) => textOf(inside))
    const zeros = zerosOf(read("xl/styles.xml"))

    let line = 0
    return all(sheet, "row").map(({ tag, inside }) => {
        line = Number(attribute(tag, "r") ?? line + 1)
        const cells: string[] = []
        let column = -1
        for (const cell of all(inside, "c")) {
            const letters = /^[A-Z]+/.exec(attribute(cell.tag, "r") ?? "")?.[0]
            column = letters ? [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1 : column + 1
            if (column > 50) break
            const type = attribute(cell.tag, "t")
            const value = unescape(all(cell.inside, "v")[0]?.inside ?? "")
            cells[column] = type === "s" ? shared[Number(value)] ?? ""
                : type === "inlineStr" ? textOf(cell.inside)
                : type === "str" ? value
                : type === "e" || value === "" ? ""
                // A number, whole as it's shown: 1.002003E+8 is 100200300.
                : (/^-?\d+$/.test(value) ? value : Number(value).toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 10 })).padStart(zeros[Number(attribute(cell.tag, "s") ?? -1)] ?? 0, "0")
        }
        return { line, cells: Array.from(cells, cell => cell ?? "") }
    })
}
