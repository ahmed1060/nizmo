'use client'

import { useState } from 'react'
import { Button, PageNote } from '@/components/ui'
import { useLanguage } from '@/context/LanguageContext'
import { useToast } from '@/context/ToastContext'
import { roleLabel } from '@/lib/role-label'
import { companyNameIn } from '@/lib/company-name'
import { postSessionUpdate, previewOn } from '@/lib/session-update'
import { replacePage } from '@/lib/replace-page'

/**
 * A role the Super Admin is previewing (ROLES_PLAN.md §6.6), as a note above
 * every page (DESIGN.md §5.5): which role, at which company, that nothing
 * can be changed while it lasts, and Exit preview.
 *
 * On the building blocks (UI_PLAN.md §5 step 5, the pages left): it was a box
 * of its own making under an eye emoji, with the old primary button.
 *
 * Exit preview always ends it, or says why (LATER_CHANGES_PLAN.md §7.23): it
 * sends the change itself, as next-auth's update() did nothing once a failed
 * background check had emptied the page's copy of the session, and the
 * button worked forever.
 */
export default function PreviewNote({ preview }: { preview: { roleName: string; roleBuiltIn?: string | null; companyId: string; companyName: string; companyNameAr?: string | null } | null | undefined }) {
    const { t, locale } = useLanguage()
    const { showToast } = useToast()
    const [leaving, setLeaving] = useState(false)
    if (!preview) return null

    const exit = async () => {
        setLeaving(true)
        const session = await postSessionUpdate({ previewRoleId: null })
        if (session && !previewOn(session)) {
            // The whole page again, not router.refresh(), which keeps the
            // page's copy of the session: every screen, and this note, read
            // the Super Admin's own. In place of this page in the history,
            // which was the preview's, and without the browser asking about
            // edits made in the preview, which couldn't be saved (review on
            // PR 451). Shown working until it has loaded.
            replacePage(`/dashboard/companies/${preview.companyId}/settings`)
            return
        }
        // Not reached, or still on: it stays, and can be pressed again.
        setLeaving(false)
        showToast(t('preview_exit_failed'), 'error')
    }

    return (
        <PageNote tone="waiting" action={<Button onClick={exit} busy={leaving}>{t('preview_exit')}</Button>}>
            {t('preview_banner').replace('{role}', roleLabel({ name: preview.roleName, builtIn: preview.roleBuiltIn }, t)).replace('{company}', () => companyNameIn(locale, { name: preview.companyName, nameAr: preview.companyNameAr }))}
        </PageNote>
    )
}
