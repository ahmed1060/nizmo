import { randomUUID } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { Client } from "pg"
import type { Session } from "next-auth"
import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { encodeGrants, type Grants } from "./permissions/grants"

const maintenance = process.env.ROLES_TEST_DATABASE_URL
const page = { page: 1, limit: 20, skip: 0 }
const actor = (id: string, grants: Grants, companyId = "one") => ({
    user: { id, role: "ADMIN", name: id, companyId, grants: encodeGrants(grants), mfaEnabled: true, stepUpAt: Date.now() },
}) as Session
const manager = actor("manager", { "cash_accounts.manage": "COMPANY" })
const giver = actor("giver", { "cash_advances.give": "COMPANY", "cash_accounts.use": "COMPANY" })
const personal = actor("personal", { "cash_advances.give": "COMPANY" })
const date = "2026-10-01"

describe.skipIf(!maintenance)("cash accounts and custody in PostgreSQL", () => {
    const name = `cash_account_test_${Date.now()}`
    let db: Client
    let prisma: typeof import("./prisma").prisma
    let accounts: typeof import("./services/cash-account.service").CashAccountService
    let custody: typeof import("./services/cash-advance.service").CashAdvanceService

    beforeAll(async () => {
        const admin = new Client({ connectionString: maintenance })
        await admin.connect()
        await admin.query(`CREATE DATABASE ${name}`)
        await admin.end()
        const url = new URL(maintenance!)
        url.pathname = `/${name}`
        db = new Client({ connectionString: url.toString() })
        await db.connect()
        for (const m of readdirSync("prisma/migrations").filter(m => m !== "migration_lock.toml").sort()) {
            await db.query(readFileSync(`prisma/migrations/${m}/migration.sql`, "utf8"))
            if (m === "20260920000000_team_leader") await db.query(`
                INSERT INTO "Company"(id,name,"updatedAt") VALUES ('one','One',now()), ('two','Two',now());
                INSERT INTO "User"(id,email,password,"firstName","lastName",role,"lastDayOffResetYear",username,"companyId",status) VALUES
                    ('manager','manager@x','x','Manager','One','ADMIN',2026,'manager','one','ACTIVE'),
                    ('giver','giver@x','x','Giver','One','ADMIN',2026,'giver','one','ACTIVE'),
                    ('personal','personal@x','x','Personal','One','ADMIN',2026,'personal','one','ACTIVE'),
                    ('receiver','receiver@x','x','Recipient','One','EMPLOYEE',2026,'receiver','one','ACTIVE'),
                    ('negative-receiver','negative@x','x','Negative','Recipient','EMPLOYEE',2026,'negativereceiver','one','ACTIVE');
            `)
        }
        await db.query(`
            UPDATE "Company" SET "cashAdvancesAllowed" = true, "cashAdvancesOn" = true;
            INSERT INTO "Role"(id,"companyId",name,"baseRole","updatedAt") VALUES
                ('cash-role','one','Cash staff','ADMIN',now()),
                ('other-role','two','Other office','ADMIN',now());
            INSERT INTO "RoleGrant"("roleId",permission,scope) VALUES
                ('cash-role','cash_accounts.use','COMPANY');
            UPDATE "User" SET "roleId"='cash-role' WHERE id='giver';
        `)
        process.env.POSTGRES_PRISMA_URL = url.toString()
        prisma = (await import("./prisma")).prisma
        accounts = (await import("./services/cash-account.service")).CashAccountService
        custody = (await import("./services/cash-advance.service")).CashAdvanceService
    }, 120_000)

    afterAll(async () => {
        await prisma?.$disconnect()
        await db?.end()
        const admin = new Client({ connectionString: maintenance })
        await admin.connect()
        await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
        await admin.end()
    })

    it("scopes funding to assigned accounts, enforces a current balance and posts only once", async () => {
        const opening = { action: "create" as const, name: "Office Cash", opening: 200, roleIds: ["cash-role"], requestId: randomUUID() }
        const account = await accounts.manage(manager, "one", opening)
        expect((await accounts.manage(manager, "one", opening)).id).toBe(account.id)
        const hidden = await accounts.manage(manager, "one", { ...opening, name: "Restricted Cash", roleIds: [], requestId: randomUUID() })
        await expect(accounts.manage(manager, "one", { ...opening, name: "Wrong company", roleIds: ["other-role"], requestId: randomUUID() }))
            .rejects.toThrow("CASH_ACCOUNT_ROLE_INVALID")
        expect((await accounts.sources(giver.user, "one")).map(row => row.id)).toEqual([account.id])
        expect(await accounts.sources(personal.user, "one")).toEqual([])
        const transfer = { kind: "GIVEN", accountId: account.id, amount: 300, date, transferTitle: "Government filing", sourceBalance: 200, requestId: randomUUID() }
        await expect(custody.record(giver, "receiver", { ...transfer, accountId: hidden.id })).rejects.toThrow("CASH_ACCOUNT_NOT_FOUND")
        await expect(custody.record(personal, "receiver", transfer)).rejects.toThrow("CASH_ACCOUNT_NOT_FOUND")
        await expect(custody.record(giver, "receiver", { ...transfer, transferTitle: "" })).rejects.toThrow("CASH_ACCOUNT_FUNDING_INVALID")
        await expect(custody.record(giver, "receiver", { ...transfer, sourceBalance: 150 })).rejects.toThrow("CASH_ACCOUNT_BALANCE_CHANGED")

        const [first, second] = await Promise.all([custody.record(giver, "receiver", transfer), custody.record(giver, "receiver", transfer)])
        expect(first.entry.id).toBe(second.entry.id)
        expect(first.entry).toMatchObject({ fundingSource: "Office Cash", transferTitle: "Government filing", amount: 300 })
        expect(await custody.heldBy("one", "receiver")).toBe(300)
        expect(Number((await prisma.cashAccount.findUniqueOrThrow({ where: { id: account.id } })).balance)).toBe(-100)
        const [movement] = await prisma.cashAccountMovement.findMany({ where: { accountId: account.id, kind: "CUSTODY" } })
        expect(movement).toMatchObject({ title: "Government filing", recipientName: "Recipient One", custodyEntryId: first.entry.id })
        expect(Number(movement.balanceAfter)).toBe(-100)
        await expect(custody.record(giver, "receiver", { ...transfer, amount: 200 })).rejects.toThrow("CASH_ACCOUNT_REQUEST_REUSED")

        // They gave most of it back already: a reversal takes back only what
        // they still hold, so it's refused rather than leaving them below zero
        // (LATER_CHANGES_PLAN.md §7.51), which would mean the company owes them.
        await custody.record(giver, "receiver", { kind: "RETURNED", amount: 280, date })
        await expect(custody.reverseAccountFunding(manager, "one", account.id, movement.id, "Entered in error"))
            .rejects.toThrow("CASH_ACCOUNT_REVERSAL_SPENT")
        // Once they hold it all again, it's reversed once, however often it's asked.
        await custody.record(giver, "receiver", { kind: "CORRECTION", amount: 280, date, note: "Counted again" })
        const reversals = await Promise.allSettled([
            custody.reverseAccountFunding(manager, "one", account.id, movement.id, "Entered in error"),
            custody.reverseAccountFunding(manager, "one", account.id, movement.id, "Entered in error"),
        ])
        expect(reversals.filter(result => result.status === "fulfilled")).toHaveLength(1)
        expect(reversals.find(result => result.status === "rejected")).toMatchObject({ reason: { message: "CASH_ACCOUNT_ALREADY_REVERSED" } })
        expect(await custody.heldBy("one", "receiver")).toBe(0)
        const ledger = await accounts.read(manager.user, "one", account.id, page)
        expect(ledger.movements.map(row => [row.kind, Number(row.balanceAfter)])).toEqual([
            ["REVERSAL", 200], ["CUSTODY", -100], ["OPENING", 200],
        ])
        // The list says each account's newest movement, without asking for its history.
        const { accounts: listed, movements } = await accounts.read(manager.user, "one", null, page)
        expect(movements).toEqual([])
        expect(listed.find(row => row.id === account.id)?.last).toMatchObject({ kind: "REVERSAL" })
        // Its own page, for an account of another company or one that's gone.
        await expect(accounts.read(manager.user, "one", "not-an-account", page)).rejects.toThrow("CASH_ACCOUNT_NOT_FOUND")
        await expect(custody.confirm(actor("receiver", {}), first.entry.id)).rejects.toThrow("CASH_ADVANCE_NOT_FOUND")
    })

    it("lets a custody giver use their own balance below zero and keeps concurrent confirmations consistent", async () => {
        await custody.record(managerWithCustody(), "personal", { kind: "CORRECTION", amount: 200, date, note: "Opening custody" })
        const send = { kind: "GIVEN", amount: 300, date, sourceBalance: 200 }
        const result = await Promise.allSettled([
            custody.record(personal, "receiver", { ...send, requestId: randomUUID() }),
            custody.record(personal, "receiver", { ...send, requestId: randomUUID() }),
        ])
        expect(result.filter(item => item.status === "fulfilled")).toHaveLength(1)
        expect(result.find(item => item.status === "rejected")).toMatchObject({ reason: { message: "CASH_ACCOUNT_BALANCE_CHANGED" } })
        expect(await custody.heldBy("one", "personal")).toBe(-100)
        const history = await custody.person(personal.user, "personal", page)
        expect(history.data).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "TRANSFERRED", amount: -300, counterpartName: "Recipient One" })]))
        expect(await custody.hasOutstanding("one", "personal")).toBe(true)
    })

    it("credits a recipient who stays below zero from either funding source", async () => {
        const receiver = "negative-receiver"
        await prisma.cashAdvanceEntry.create({
            data: { companyId: "one", userId: receiver, kind: "TRANSFERRED", amount: -3545, date: new Date(date), recordedById: "manager" },
        })
        const sourceBalance = (await custody.purposes(personal.user, receiver)).funding.personal
        const ownTransfer = await custody.record(personal, receiver, {
            kind: "GIVEN", amount: 882, date, sourceBalance, requestId: randomUUID(),
        })
        expect(ownTransfer).toMatchObject({ balance: -2663, entry: { kind: "GIVEN", amount: 882 } })
        expect(await custody.heldBy("one", "personal")).toBe(Number(sourceBalance) - 882)

        const account = await accounts.manage(manager, "one", {
            action: "create", name: "Visa", opening: -155, roleIds: ["cash-role"], requestId: randomUUID(),
        })
        const accountTransfer = await custody.record(giver, receiver, {
            kind: "GIVEN", amount: 155, date, accountId: account.id, transferTitle: "Filing", sourceBalance: -155, requestId: randomUUID(),
        })
        expect(accountTransfer).toMatchObject({ balance: -2508, entry: { kind: "GIVEN", amount: 155 } })
        expect(Number((await prisma.cashAccount.findUniqueOrThrow({ where: { id: account.id } })).balance)).toBe(-310)

        // Given by mistake, it's taken back though they're still below zero:
        // the company owes them what it did before, and no more.
        const movement = await prisma.cashAccountMovement.findFirstOrThrow({ where: { accountId: account.id, kind: "CUSTODY" } })
        // Not once they've left, though: their final settlement has paid it.
        await db.query(`UPDATE "User" SET status = 'ARCHIVED' WHERE id = $1`, [receiver])
        await expect(custody.reverseAccountFunding(manager, "one", account.id, movement.id, "Entered in error"))
            .rejects.toThrow("CASH_ACCOUNT_REVERSAL_SPENT")
        await db.query(`UPDATE "User" SET status = 'ACTIVE' WHERE id = $1`, [receiver])
        await custody.reverseAccountFunding(manager, "one", account.id, movement.id, "Entered in error")
        expect(await custody.heldBy("one", receiver)).toBe(-2663)
        expect(Number((await prisma.cashAccount.findUniqueOrThrow({ where: { id: account.id } })).balance)).toBe(-155)
    })

    it("gives custody only to someone whose role has Hold custody, and lets only such a giver give from their own (§7.51)", async () => {
        await db.query(`DELETE FROM "RoleGrant" WHERE permission = 'cash_advances.hold' AND "roleId" = (SELECT "roleId" FROM "User" WHERE id = 'receiver')`)
        await expect(custody.record(managerWithCustody(), "receiver", { kind: "GIVEN", amount: 10, date }))
            .rejects.toThrow("CASH_ADVANCE_CANNOT_HOLD")
        await db.query(`INSERT INTO "RoleGrant"("roleId", permission, scope) SELECT "roleId", 'cash_advances.hold', 'OWN' FROM "User" WHERE id = 'receiver'`)
        await db.query(`DELETE FROM "RoleGrant" WHERE permission = 'cash_advances.hold' AND "roleId" = (SELECT "roleId" FROM "User" WHERE id = 'personal')`)
        expect((await custody.purposes(personal.user, "receiver")).funding.personal).toBeNull()
        await expect(custody.record(personal, "receiver", { kind: "GIVEN", amount: 10, date, requestId: randomUUID() }))
            .rejects.toThrow("CASH_ACCOUNT_SOURCE_REQUIRED")
        await db.query(`INSERT INTO "RoleGrant"("roleId", permission, scope) SELECT "roleId", 'cash_advances.hold', 'OWN' FROM "User" WHERE id = 'personal'`)
        expect((await custody.purposes(personal.user, "receiver")).holds).toBe(true)
    })

    function managerWithCustody() {
        return actor("manager", { "cash_accounts.manage": "COMPANY", "cash_advances.give": "COMPANY" })
    }
})
