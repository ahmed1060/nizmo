import { describe, it, expect } from "vitest"
import { PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFString, degrees } from "pdf-lib"
import { readFileSync } from "node:fs"
import { bareJpeg, pagePhotoEdge, PDF_PHOTO_EDGE, signedOrLocked, smallerPdf, tryPdf, type DrawJpeg } from "./smaller-pdf"

/** Scanned PDFs made smaller before they're uploaded (LATER_CHANGES_PLAN.md §7.77, PR 4). */

const KB = 1024

/** What a page's photo comes back as: a tenth of it, and what was asked for. */
function drawing(width = 1414, height = 2000) {
    const asked: { edge: number; quality: number }[] = []
    const draw: DrawJpeg = async (jpeg, edge, quality) => {
        asked.push({ edge, quality })
        return { bytes: jpeg.slice(0, Math.round(jpeg.length / 10)), width, height }
    }
    return { asked, draw }
}

type Photo = { width?: number; height?: number; space?: unknown; extra?: Record<string, unknown> }
/** A PDF with a page for each photo, all of it its photo, as a scanner makes one. */
async function scan(photos: Photo[], { size = [595, 842] as [number, number], change }: { size?: [number, number]; change?: (pdf: PDFDocument) => void } = {}) {
    const pdf = await PDFDocument.create()
    for (const { width = 2480, height = 3508, space = "DeviceRGB", extra = {} } of photos) {
        const contents = new Uint8Array(400 * KB).fill(7)
        contents.set([0xff, 0xd8, 0xff, 0xda])
        const dict = pdf.context.obj({ Type: "XObject", Subtype: "Image", Width: width, Height: height, BitsPerComponent: 8, Filter: "DCTDecode", ColorSpace: space as never, Length: contents.length, ...extra } as never) as unknown as PDFRawStream["dict"]
        const ref = pdf.context.register(PDFRawStream.of(dict, contents))
        const page = pdf.addPage(size)
        page.node.setXObject(PDFName.of("Page"), ref)
    }
    change?.(pdf)
    return pdf.save()
}
const photosIn = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).context.enumerateIndirectObjects().map(([, o]) => o)
    .filter((o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"))

describe("a scanned PDF", () => {
    it("has each page's photo drawn again, and the same pages", async () => {
        const { asked, draw } = drawing()
        const before = await scan([{}, {}, {}], { change: pdf => pdf.getPage(1).setRotation(degrees(90)) })
        const after = (await smallerPdf(before, draw))!
        expect(after.length).toBeLessThan(before.length / 5)
        expect(asked).toEqual(Array(3).fill({ edge: 2000, quality: 0.75 }))
        const pdf = await PDFDocument.load(after)
        expect(pdf.getPages().map(p => [p.getWidth(), p.getHeight(), p.getRotation().angle])).toEqual([[595, 842, 0], [595, 842, 90], [595, 842, 0]])
        for (const photo of await photosIn(after)) {
            expect([(photo.dict.get(PDFName.of("Width")) as PDFNumber).asNumber(), (photo.dict.get(PDFName.of("Height")) as PDFNumber).asNumber()]).toEqual([1414, 2000])
        }
    })

    it("keeps what else is in it, such as its title and a form", async () => {
        const before = await scan([{}], { change: pdf => { pdf.setTitle("عقد"); pdf.getForm().createTextField("name").setText("Mona") } })
        const pdf = await PDFDocument.load((await smallerPdf(before, drawing().draw))!)
        expect(pdf.getTitle()).toBe("عقد")
        expect(pdf.getForm().getTextField("name").getText()).toBe("Mona")
    })

    it("keeps the colours the file gives a photo, by their profile or measures", async () => {
        for (const colours of ["profile", "measured"]) {
            const before = await scan([{}], {
                change: pdf => {
                    const photo = pdf.context.enumerateIndirectObjects().map(([, o]) => o).find((o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"))!
                    photo.dict.set(PDFName.of("ColorSpace"), colours === "profile"
                        ? pdf.context.obj([PDFName.of("ICCBased"), pdf.context.register(pdf.context.stream(new Uint8Array(4), { N: 3 }))])
                        : pdf.context.obj([PDFName.of("CalRGB"), { WhitePoint: [0.95, 1, 1.09], Gamma: [2.2, 2.2, 2.2] }]))
                },
            })
            const [was] = await photosIn(before), [now] = await photosIn((await smallerPdf(before, drawing().draw))!)
            expect(now.contents.length, colours).toBeLessThan(was.contents.length)
            expect(String(now.dict.get(PDFName.of("ColorSpace"))), colours).toBe(String(was.dict.get(PDFName.of("ColorSpace"))))
        }
    })

    it("a plain grey one is drawn too, as what's drawn is: red, green and blue", async () => {
        const [photo] = await photosIn((await smallerPdf(await scan([{ space: "DeviceGray" }]), drawing().draw))!)
        expect(photo.dict.get(PDFName.of("ColorSpace"))).toBe(PDFName.of("DeviceRGB"))
    })
})

describe("a PDF that goes as it is", () => {
    it("signed, whether that's said in plain bytes or packed away", async () => {
        const signed = (extra: object) => scan([{}], { change: pdf => { pdf.catalog.set(PDFName.of("X"), pdf.context.register(pdf.context.obj({ Type: "Sig", Contents: PDFString.of("x"), ...extra } as never))) } })
        const { asked, draw } = drawing()
        expect(await smallerPdf(await signed({ ByteRange: [0, 1, 2, 3] }), draw)).toBeNull()
        expect(await smallerPdf(await signed({}), draw)).toBeNull()
        expect(asked).toEqual([])
    })

    it("locked", () => {
        expect(signedOrLocked(new TextEncoder().encode("trailer << /Encrypt 5 0 R >>"))).toBe(true)
        expect(signedOrLocked(new TextEncoder().encode("trailer << /Root 1 0 R >>"))).toBe(false)
    })

    it("in a printer's four colours, or a grey of its own", async () => {
        for (const colours of [1, 4]) {
            const before = await scan([{}], {
                change: pdf => {
                    const photo = pdf.context.enumerateIndirectObjects().map(([, o]) => o).find((o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"))!
                    photo.dict.set(PDFName.of("ColorSpace"), pdf.context.obj([PDFName.of("ICCBased"), pdf.context.register(pdf.context.stream(new Uint8Array(4), { N: colours }))]))
                },
            })
            expect(await smallerPdf(before, drawing().draw), String(colours)).toBeNull()
        }
        expect(await smallerPdf(await scan([{ space: ["CalGray", { WhitePoint: [0.95, 1, 1.09] }] }]), drawing().draw)).toBeNull()
    })

    it("with nothing in it drawn as a plain photo, or whose photos don't get smaller", async () => {
        for (const photo of [{ space: "DeviceCMYK" }, { extra: { Decode: [1, 0, 1, 0, 1, 0] } }, { extra: { Mask: [0, 0, 0, 0, 0, 0] } }, { extra: { Filter: "JPXDecode" } }, { extra: { Filter: ["FlateDecode", "DCTDecode"] } }, { extra: { DecodeParms: { ColorTransform: 0 } } }, { extra: { DecodeParms: [{ ColorTransform: 0 }] } }]) {
            expect(await smallerPdf(await scan([photo]), drawing().draw), JSON.stringify(photo)).toBeNull()
        }
        const same: DrawJpeg = async jpeg => ({ bytes: jpeg, width: 1, height: 1 })
        expect(await smallerPdf(await scan([{}]), same)).toBeNull()
        expect(await smallerPdf(await scan([{}]), async () => null)).toBeNull()
        const empty = await PDFDocument.create()
        empty.addPage()
        expect(await smallerPdf(await empty.save(), drawing().draw)).toBeNull()
    })
})

describe("why a PDF stays as it is", () => {
    const why = async (pdf: Uint8Array, draw: DrawJpeg = drawing().draw) => { const tried = await tryPdf(pdf, draw); return "stays" in tried ? tried.stays : null }
    const profiled = (colours: number, extra = {}) => scan([{ extra }], {
        change: pdf => {
            const photo = pdf.context.enumerateIndirectObjects().map(([, o]) => o).find((o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"))!
            photo.dict.set(PDFName.of("ColorSpace"), pdf.context.obj([PDFName.of("ICCBased"), pdf.context.register(pdf.context.stream(new Uint8Array(4), { N: colours }))]))
        },
    })

    it("by the kind of its photos", async () => {
        const kinds: [Photo, string][] = [
            [{ extra: { Filter: ["FlateDecode", "DCTDecode"] } }, "packed"], [{ extra: { Filter: "JPXDecode" } }, "jpeg_2000"],
            [{ extra: { Filter: "CCITTFaxDecode", BitsPerComponent: 1 } }, "black_white"], [{ extra: { Filter: "JBIG2Decode" } }, "black_white"], [{ extra: { Filter: "FlateDecode", BitsPerComponent: 1 } }, "black_white"],
            [{ extra: { Filter: "FlateDecode" } }, "lossless"], [{ space: "DeviceCMYK" }, "colours"], [{ extra: { DecodeParms: { ColorTransform: 0 } } }, "colours"],
            [{ extra: { Mask: [0, 0, 0, 0, 0, 0] } }, "see_through"], [{ space: ["CalGray", { WhitePoint: [0.95, 1, 1.09] }] }, "grey"],
            // The colours are what matters, however it's turned round or packed.
            [{ space: "DeviceCMYK", extra: { Decode: [1, 0, 1, 0, 1, 0, 1, 0] } }, "colours"],
            [{ space: "DeviceCMYK", extra: { Filter: ["FlateDecode", "DCTDecode"] } }, "colours"],
        ]
        for (const [photo, stays] of kinds) expect(await why(await scan([photo])), JSON.stringify(photo)).toBe(stays)
        expect(await why(await profiled(1))).toBe("grey")
        expect(await why(await profiled(4))).toBe("colours")
        expect(await why(await profiled(3, { Filter: ["FlateDecode", "DCTDecode"] }))).toBe("packed")
    })

    it("by what most of it is", async () => {
        const fax = { extra: { Filter: "CCITTFaxDecode", BitsPerComponent: 1 } }, cmyk = { space: "DeviceCMYK" }
        expect(await why(await scan([fax, cmyk, cmyk]))).toBe("colours")
        const mostlyText = (pdf: PDFDocument) => { pdf.context.register(pdf.context.stream(new Uint8Array(900 * KB))) }
        expect(await why(await scan([fax, cmyk], { change: mostlyText }))).toBe("text")
    })

    it("small already, signed, or not at all where it becomes smaller", async () => {
        expect(await why(await scan([{}]), async jpeg => ({ bytes: jpeg, width: 1, height: 1 }))).toBe("small")
        expect(await why(new TextEncoder().encode("trailer << /Encrypt 5 0 R >>"))).toBe("signed")
        expect(await why(await scan([{}]))).toBeNull()
    })
})

describe("a photo that says how see-through another is", () => {
    it("stays as it is, beside a page's photo that's drawn again", async () => {
        const before = await scan([{}, { space: "DeviceGray", width: 700 }, {}], {
            change: pdf => {
                const photos = pdf.context.enumerateIndirectObjects().filter((entry): entry is [typeof entry[0], PDFRawStream] => entry[1] instanceof PDFRawStream && entry[1].dict.get(PDFName.of("Subtype")) === PDFName.of("Image"))
                photos[2][1].dict.set(PDFName.of("SMask"), photos[1][0])
            },
        })
        const { asked, draw } = drawing()
        const after = await photosIn((await smallerPdf(before, draw))!)
        expect(asked).toHaveLength(1)
        expect(after.map(photo => [String(photo.dict.get(PDFName.of("ColorSpace"))), (photo.dict.get(PDFName.of("Width")) as PDFNumber).asNumber()]))
            .toEqual([["/DeviceRGB", 1414], ["/DeviceGray", 700], ["/DeviceRGB", 2480]])
    })
})

describe("how a page's photo is drawn", () => {
    it("at 2000 for A4, and as many dots to an inch for a larger page", () => {
        expect(pagePhotoEdge(3508, 842)).toBe(PDF_PHOTO_EDGE)
        expect(pagePhotoEdge(3508, 420)).toBe(PDF_PHOTO_EDGE)
        expect(pagePhotoEdge(9933, 3370)).toBe(8005)
        // A page as large as its photo has dots says nothing of its size.
        expect(pagePhotoEdge(3508, 3508)).toBe(PDF_PHOTO_EDGE)
    })

    it("as it lies in the file, whichever way its camera was held, and with no colours of its own", () => {
        const exif = [0xff, 0xe1, 0, 6, 1, 2, 3, 4], profile = [0xff, 0xe2, 0, 4, 1, 2], tables = [0xff, 0xdb, 0, 3, 9], scanned = [0xff, 0xda, 5, 5, 5]
        expect([...bareJpeg(new Uint8Array([0xff, 0xd8, ...exif, ...profile, ...tables, ...scanned]))]).toEqual([0xff, 0xd8, ...tables, ...scanned])
        const odd = new Uint8Array([1, 2, 3])
        expect(bareJpeg(odd)).toBe(odd)
        const cut = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1])
        expect(bareJpeg(cut)).toBe(cut)
    })

    it("pdf-lib is loaded only once a PDF is picked", () => {
        const file = readFileSync("lib/smaller-file.ts", "utf8")
        expect(file).toContain("await import('@/lib/smaller-pdf')")
        expect(file).not.toMatch(/^import .*(?:pdf-lib|smaller-pdf)/m)
    })
})
