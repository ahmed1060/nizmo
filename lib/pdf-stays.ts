/**
 * Why a PDF stays as it is (LATER_CHANGES_PLAN.md §7.77, PR 7): what most of
 * its bytes are, of those that weren't made smaller, or what stopped the whole
 * file. Apart from lib/smaller-pdf.ts, which is loaded only when it's needed.
 */
export type PdfStays =
    /** Mostly text, fonts and drawings, with few photos or none. */
    | 'text'
    /** Photos that were drawn again, and came out no smaller. */
    | 'small'
    /** JPEGs a scanner packed a second time, which would be drawn if they were opened first. */
    | 'packed'
    /** Grey JPEGs with a colour profile of their own. */
    | 'grey'
    /** JPEGs in a printer's four colours, or others than red, green and blue. */
    | 'colours'
    /** Photos with something see-through, cut out or turned round. */
    | 'see_through'
    /** Pages in black and white only, as a fax has them. */
    | 'black_white'
    | 'jpeg_2000'
    /** Photos that aren't JPEGs, kept dot for dot. */
    | 'lossless'
    /** Signed or locked. */
    | 'signed'
    /** Something in it isn't understood, or it didn't come out with the same pages. */
    | 'not_understood'
    /** It took too long. */
    | 'slow'
