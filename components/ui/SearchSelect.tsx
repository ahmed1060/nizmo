'use client'

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { CaretDownIcon, CheckIcon, MagnifyingGlassIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { Icon, type PhosphorIcon } from './Icon'
import type { SelectOption } from './Field'
import { cx } from './cx'

/**
 * A name as it's compared with what's typed: lower case, without the Arabic
 * marks over and under the letters, and with the letters that are written
 * more than one way written one way (أ إ آ as ا, ى as ي, ة as ه), so
 * "احمد" finds "أحمد".
 */
export function foldForSearch(text: string): string {
    return text
        .toLocaleLowerCase()
        .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
        .replace(/[أإآٱ]/g, 'ا')
        .replace(/ى/g, 'ي')
        .replace(/ة/g, 'ه')
        .replace(/\s+/g, ' ')
        .trim()
}

/** Whether an option's label holds what's typed; nothing typed holds every one. */
export function optionMatches(label: string, typed: string): boolean {
    const want = foldForSearch(typed)
    return !want || foldForSearch(label).includes(want)
}

export type OptionGroup = { label: string; options: SelectOption[] }

/**
 * The options and groups that hold what's typed, in their order. The first
 * option, the one that clears the filter ("All clients"), stays while
 * nothing is typed; a group none of whose options match is left out.
 */
export function matchingOptions(options: SelectOption[], groups: OptionGroup[], typed: string) {
    return {
        options: options.filter(o => optionMatches(o.label, typed)),
        groups: groups.map(g => ({ label: g.label, options: g.options.filter(o => optionMatches(o.label, typed)) })).filter(g => g.options.length > 0),
    }
}

/**
 * Where the keys go from `at` in `count` options, the ones that can be picked
 * being `pickable`: down and up wrap round, Home and End go to the ends, and
 * an option that can't be picked is stepped over. -1 when none can be.
 */
export function nextActive(key: string, at: number, pickable: boolean[]): number {
    const count = pickable.length
    if (!pickable.some(Boolean)) return -1
    const step = key === 'ArrowUp' || key === 'End' ? -1 : 1
    // From nothing under the keys, down starts at the top and up at the bottom.
    let i = key === 'Home' || (at < 0 && step > 0) ? -1 : key === 'End' || at < 0 ? count : at
    for (let n = 0; n < count; n++) {
        i = (i + step + count) % count
        if (pickable[i]) return i
    }
    return -1
}

/**
 * A filter's select with a search box in its list (DESIGN.md §5.3), for a
 * filter with many options, such as the employees or the clients: it looks
 * as the filter bar's other selects do, and opening it puts the cursor in a
 * search box over its options, which narrows them as it's typed. The arrow
 * keys move through what's left, Enter picks, Escape closes it and returns to
 * it, and Tab or a click elsewhere closes it.
 *
 * Filters with a few fixed options (a status, the order) stay plain selects.
 */
export function SearchSelect({ id, icon, value, onValueChange, options, groups = [], name, disabled, className, 'aria-describedby': describedBy, 'aria-invalid': invalid }: {
    id?: string
    icon?: PhosphorIcon
    value: string
    onValueChange: (value: string) => void
    options: SelectOption[]
    groups?: OptionGroup[]
    /** Sent with a form, as a select's name is. */
    name?: string
    disabled?: boolean
    className?: string
    'aria-describedby'?: string
    'aria-invalid'?: true
}) {
    const { t } = useLanguage()
    const listId = useId()
    const [open, setOpen] = useState(false)
    const [typed, setTyped] = useState('')
    const [active, setActive] = useState(-1)
    const wrapper = useRef<HTMLDivElement>(null)
    const trigger = useRef<HTMLButtonElement>(null)
    const search = useRef<HTMLInputElement>(null)

    const everyOption = useMemo(() => [...options, ...groups.flatMap(g => g.options)], [options, groups])
    const chosen = everyOption.find(o => o.value === value) ?? everyOption[0]
    const shown = useMemo(() => matchingOptions(options, groups, typed), [options, groups, typed])
    // The options as the keys meet them: the ones at the top, then each group's.
    const flat = useMemo(() => [...shown.options, ...shown.groups.flatMap(g => g.options)], [shown])
    const optionId = (i: number) => `${listId}-${i}`

    const close = (refocus: boolean) => {
        setOpen(false)
        setTyped('')
        setActive(-1)
        if (refocus) trigger.current?.focus()
    }
    const pick = (o: SelectOption) => {
        if (o.disabled) return
        close(true)
        if (o.value !== value) onValueChange(o.value)
    }

    // Opened, the cursor goes to the search, with the keys on what's picked.
    useEffect(() => {
        if (!open) return
        search.current?.focus()
        setActive(flat.findIndex(o => o.value === value && !o.disabled))
        // Only on opening: typing moves the keys to the first match below.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open])

    // A click or a tap anywhere else closes it, as a select's list does.
    useEffect(() => {
        if (!open) return
        const outside = (e: Event) => { if (!wrapper.current?.contains(e.target as Node)) close(false) }
        document.addEventListener('pointerdown', outside)
        return () => document.removeEventListener('pointerdown', outside)
    }, [open])

    // The option under the keys stays in sight in a long list.
    useEffect(() => {
        if (!open || active < 0) return
        document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, active])

    const type = (next: string) => {
        setTyped(next)
        const matches = matchingOptions(options, groups, next)
        const all = [...matches.options, ...matches.groups.flatMap(g => g.options)]
        setActive(all.findIndex(o => !o.disabled))
    }

    const onTriggerKey = (e: KeyboardEvent<HTMLButtonElement>) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true) }
    }
    const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || ((e.key === 'Home' || e.key === 'End') && e.ctrlKey)) {
            e.preventDefault()
            setActive(nextActive(e.key, active, flat.map(o => !o.disabled)))
        } else if (e.key === 'Enter') {
            // Enter never sends a form the filter is in.
            e.preventDefault()
            if (active >= 0 && flat[active]) pick(flat[active])
        } else if (e.key === 'Escape') {
            // Only the list closes: a dialog around it gets the next Escape.
            e.preventDefault()
            e.stopPropagation()
            close(true)
        } else if (e.key === 'Tab') {
            close(false)
        }
    }

    let at = -1
    const row = (o: SelectOption) => {
        const i = ++at
        const selected = o.value === value
        return (
            <li key={o.value} id={optionId(i)} role="option" aria-selected={selected} aria-disabled={o.disabled || undefined}
                className="ui-suggestion ui-searchselect-option" data-active={i === active || undefined}
                // Kept from taking the focus, so the search keeps it.
                onMouseDown={e => e.preventDefault()} onMouseMove={() => { if (!o.disabled && i !== active) setActive(i) }} onClick={() => pick(o)}>
                <bdi>{o.label}</bdi>
                {selected && <Icon icon={CheckIcon} size={16} className="ui-searchselect-check" />}
            </li>
        )
    }

    return (
        <div ref={wrapper} className="ui-searchselect">
            <span className={cx('ui-control', icon && 'has-start-icon')}>
                {icon && <Icon icon={icon} size={16} />}
                {/* The id is the Field's label's: it names the button, and what it says is the value. */}
                <button ref={trigger} type="button" id={id} className={cx('ui-select ui-searchselect-trigger', className)}
                    role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={listId} aria-describedby={describedBy} aria-invalid={invalid}
                    disabled={disabled} onClick={() => (open ? close(true) : setOpen(true))} onKeyDown={onTriggerKey}>
                    <bdi className="ui-searchselect-value">{chosen?.label ?? ''}</bdi>
                </button>
                <Icon icon={CaretDownIcon} size={16} className="ui-icon-end" />
            </span>
            {name && <input type="hidden" name={name} value={value} />}
            <div className="ui-searchselect-pop" hidden={!open}>
                <span className="ui-control has-start-icon">
                    <Icon icon={MagnifyingGlassIcon} size={16} />
                    <input ref={search} type="search" className="ui-input" autoComplete="off" value={typed}
                        placeholder={t('ui_search_options')} aria-label={t('ui_search_options')}
                        role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={listId}
                        aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
                        onChange={e => type(e.target.value)} onKeyDown={onSearchKey} />
                </span>
                <ul id={listId} role="listbox" className="ui-searchselect-list">
                    {shown.options.map(row)}
                    {shown.groups.map(g => (
                        <li key={g.label} role="group" aria-label={g.label} className="ui-searchselect-group">
                            <span className="ui-searchselect-heading" aria-hidden>{g.label}</span>
                            <ul role="none">{g.options.map(row)}</ul>
                        </li>
                    ))}
                    {flat.length === 0 && <li role="none" className="ui-searchselect-empty">{t('ui_no_matching_options')}</li>}
                </ul>
            </div>
        </div>
    )
}
