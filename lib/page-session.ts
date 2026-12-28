import { cache } from "react"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"

/** Who a page is drawn for, read once in a request however many ask: its layout, its metadata and the page. */
export const pageSession = cache(() => getServerSession(authOptions))
