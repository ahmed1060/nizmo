/**
 * For a real database's tests: puts each company's people on every client of
 * theirs, those there and those added later (CLIENTS_PLAN.md §9.2), so a test
 * of what a permission opens isn't one of which clients someone sees. That
 * rule has its own tests, lib/client-visibility.test.ts.
 */
export const EVERYONE_ON_CLIENTS = `
INSERT INTO "ClientStaff"("clientId", "userId")
    SELECT c.id, u.id FROM "Client" c JOIN "User" u ON u."companyId" = c."companyId" WHERE u.role <> 'SUPER_ADMIN' ON CONFLICT DO NOTHING;
CREATE FUNCTION test_everyone_on_clients() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_TABLE_NAME = 'Client' THEN
        INSERT INTO "ClientStaff"("clientId", "userId") SELECT NEW.id, u.id FROM "User" u WHERE u."companyId" = NEW."companyId" AND u.role <> 'SUPER_ADMIN' ON CONFLICT DO NOTHING;
    ELSE
        INSERT INTO "ClientStaff"("clientId", "userId") SELECT c.id, NEW.id FROM "Client" c WHERE c."companyId" = NEW."companyId" AND NEW.role <> 'SUPER_ADMIN' ON CONFLICT DO NOTHING;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER test_everyone_on_client AFTER INSERT ON "Client" FOR EACH ROW EXECUTE FUNCTION test_everyone_on_clients();
CREATE TRIGGER test_everyone_on_user AFTER INSERT ON "User" FOR EACH ROW EXECUTE FUNCTION test_everyone_on_clients();
`
