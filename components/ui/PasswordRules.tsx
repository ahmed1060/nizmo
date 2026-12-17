'use client'

import { CheckCircleIcon, CircleIcon, XCircleIcon } from '@phosphor-icons/react/ssr'
import { useLanguage } from '@/context/LanguageContext'
import { PASSWORD_RULES, PASSWORD_RULE_WORDS, passwordRulesMet, type PasswordRuleOrCurrent } from '@/lib/password-rules'
import { Icon } from './Icon'
import { cx } from './cx'

type LineState = 'met' | 'missing' | 'open'

/**
 * The list under a new password that someone chooses for themselves
 * (LATER_CHANGES_PLAN.md §7.60): each rule ticked as it's met, while they
 * type. After a save is tried, a rule still not met is in the error's colour
 * (`tried`). The last line, that it isn't the password the account has now,
 * is ticked only where that can be told here (`current`, on a form that asks
 * for it), and otherwise stays open until the server says (`refused`). With
 * `confirm`, a line says whether the two passwords match. A first password,
 * set from an invitation, has none before it, so `first` leaves that line out.
 *
 * One list for every place a person sets their own password, so they read
 * the same everywhere: the first sign-in, Security settings, Forgot your
 * password, and the client's area.
 */
export function PasswordRules({ password, current, refused = [], confirm, tried = false, first = false, id }: {
    password: string
    first?: boolean
    current?: string
    refused?: readonly PasswordRuleOrCurrent[]
    confirm?: string
    tried?: boolean
    id?: string
}) {
    const { t } = useLanguage()
    const met = passwordRulesMet(password)
    const ruleState = (rule: PasswordRuleOrCurrent): LineState => {
        if (rule === 'notCurrent') {
            if (refused.includes('notCurrent')) return 'missing'
            if (current !== undefined && password && current) return password === current ? 'missing' : 'met'
            return 'open'
        }
        if (met[rule]) return 'met'
        return tried || refused.includes(rule) ? 'missing' : 'open'
    }
    const lines: { key: string; text: string; state: LineState }[] = [...PASSWORD_RULES, ...(first ? [] : ['notCurrent' as const])].map(rule => ({
        key: rule, text: t(PASSWORD_RULE_WORDS[rule]), state: ruleState(rule),
    }))
    if (confirm !== undefined) {
        lines.push({ key: 'match', text: t('passwords_match'), state: confirm && confirm === password ? 'met' : tried && confirm !== password ? 'missing' : 'open' })
    }
    return (
        <div className="ui-password-rules" id={id}>
            <p className="ui-password-rules-title">{t('password_rules_title')}</p>
            <ul>
                {lines.map(line => (
                    <li key={line.key} className={cx(line.state === 'met' && 'is-met', line.state === 'missing' && 'is-missing')}>
                        <Icon icon={line.state === 'met' ? CheckCircleIcon : line.state === 'missing' ? XCircleIcon : CircleIcon} size={16} />
                        <span>{line.text}</span>
                        {/* What the colour and the icon say, for a screen reader. */}
                        {line.state !== 'open' && <span className="ui-visually-hidden">{t(line.state === 'met' ? 'password_rule_met' : 'password_rule_unmet')}</span>}
                    </li>
                ))}
            </ul>
        </div>
    )
}
