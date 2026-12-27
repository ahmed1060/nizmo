/**
 * What the Tax Authority sent a client, as the office's tax server read it
 * (TAX_SERVER_PLAN.md §1): official letters, alerts and bell notifications,
 * in one list. What the server and the screens share.
 */

import { CLIENT_PAGE_LIMIT } from "./client-list"

export const NOTICE_KINDS = ["LETTERS", "ALERTS", "BELL"] as const
export type NoticeKind = (typeof NOTICE_KINDS)[number]

export const noticeKind = (value: unknown): NoticeKind | null => NOTICE_KINDS.find(kind => kind === value) ?? null

/** How many to a page on a client's page, as its other lists have. */
export const NOTICES_PAGE = CLIENT_PAGE_LIMIT

export type TaxNoticeRow = {
    id: string
    kind: NoticeKind
    /** Its number on the portal. The program makes one up for an alert or a bell notification with none, so only a letter's is shown. */
    number: string
    title: string
    text: string | null
    /** An alert's, in the portal's word. */
    importance: string | null
    /** YYYY-MM-DD; null where the portal gives none. */
    day: string | null
    /** A letter's file is on the office's server. */
    fileReady: boolean
}

/** A kind the last run couldn't read, and the day what's kept of it is from: null where none ever came. */
export type StaleKind = { kind: NoticeKind; readOn: string | null }

export type TaxNotices = { notices: TaxNoticeRow[]; total: number; stale: StaleKind[] }

/** What the last run couldn't read, a line for each: all three in one where they're from the same day. */
export function staleLines(stale: StaleKind[], shown: NoticeKind | null): { what: NoticeKind | "ALL"; readOn: string | null }[] {
    const its = shown ? stale.filter(s => s.kind === shown) : stale
    if (its.length === NOTICE_KINDS.length && its.every(s => s.readOn === its[0].readOn)) return [{ what: "ALL", readOn: its[0].readOn }]
    return its.map(s => ({ what: s.kind, readOn: s.readOn }))
}

/** Where a client's are read from, a page at a time. */
export function taxNoticesUrl(clientId: string, kind: NoticeKind | null, page: number): string {
    return `/api/tax-notices?${new URLSearchParams({ clientId, ...(kind ? { kind } : {}), limit: String(NOTICES_PAGE), page: String(page) })}`
}
