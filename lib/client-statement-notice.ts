import { type StatementPeriod } from "@/lib/client-statement"
import { type NoticeText } from "@/lib/notice"

export const CLIENT_STATEMENT_APPROVED = "CLIENT_STATEMENT_APPROVED"

export function statementApprovalNotice(number: number, period: StatementPeriod): NoticeText {
    return {
        key: "notice_client_statement_approved",
        params: {
            n: number,
            period: period.from === period.to ? { date: period.from } : {
                key: "notice_client_statement_period",
                params: { from: { date: period.from }, to: { date: period.to } },
            },
        },
    }
}
