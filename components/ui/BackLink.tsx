'use client'

import Link from 'next/link'
import type { ReactNode } from 'react'
import { ArrowLeftIcon } from '@phosphor-icons/react/ssr'
import { useReturnPlace } from '@/lib/useReturnPlace'
import { Icon } from './Icon'

/** The link above a page's title to the list it belongs to: as the list was left, where the page was opened from it. */
export function BackLink({ href, label }: { href: string; label: ReactNode }) {
    return (
        <Link href={useReturnPlace(href)} className="ui-back-link" prefetch={false}>
            <Icon icon={ArrowLeftIcon} size={16} directional />
            {label}
        </Link>
    )
}
