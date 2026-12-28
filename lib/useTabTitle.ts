"use client"

import { useEffect } from "react"
import { keepTitle } from "./tab-title"

/** The browser tab's title while this is on the page; null leaves the page's own. */
export function useTabTitle(title: string | null): void {
    useEffect(() => title === null ? undefined : keepTitle(title), [title])
}
