import { guardModule } from "@/lib/features/guard"

// The office's tax server is the client portal's (TAX_SERVER_PLAN.md): a
// company whose package hasn't it is refused by the address too.
export default async function TaxServerGuideLayout({ children }: { children: React.ReactNode }) {
    const locked = await guardModule('TAX_POSITION')
    return locked ?? <>{children}</>
}
