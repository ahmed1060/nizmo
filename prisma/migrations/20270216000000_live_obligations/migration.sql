-- Live updates, part 7 (REALTIME_PLAN.md; LATER_CHANGES_PLAN.md §7.33,
-- 33b): the database says when a company's obligations change, so the
-- Obligations list and an obligation's page draw themselves again, as the
-- tasks' do.
--
-- Only adds things: two functions and the triggers that call them. No row is
-- read or changed by it, and nothing anyone does today works differently.
--
-- As the other parts' signals, it says only that something changed, never
-- what: its event is 'obligations' and its payload empty. No titles, no
-- names. It goes on the channel part 1 already lets a company's people hear
-- (tasks:<company id>), and on each Super Admin's own (notices:<id>), through
-- part 4a's live_company_signal: with no company in view, a Super Admin's
-- list is every company's, and they hear no company's channel then.
--
-- Every change is covered, from its two tables: an obligation given (by hand
-- or by the overnight run's repeat), changed or deleted ("Obligation"), and
-- someone put on it or taken off it ("_ObligationAssignees"). One per
-- statement for each company it touched, and one for each Super Admin; a
-- statement that touched nothing, or only obligations of no company, sends
-- none.

-- As the other parts' triggers, each branch reads only the transition table
-- its event has; a branch not taken is never planned, so the other is never
-- looked for. An update reads both, as an obligation may move company.
CREATE OR REPLACE FUNCTION live_obligations_changed() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        PERFORM live_company_signal('obligations', array(SELECT "companyId" FROM live_new));
    ELSIF TG_OP = 'DELETE' THEN
        PERFORM live_company_signal('obligations', array(SELECT "companyId" FROM live_old));
    ELSE
        PERFORM live_company_signal('obligations', array(SELECT "companyId" FROM live_new UNION SELECT "companyId" FROM live_old));
    END IF;
    RETURN NULL;
END
$$;

-- Someone put on one or taken off it: its company, from the obligation ("A").
-- Taken off as the obligation is deleted, it's gone already, and its own
-- trigger has said so.
CREATE OR REPLACE FUNCTION live_obligation_people_changed() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        PERFORM live_company_signal('obligations', array(
            SELECT o."companyId" FROM live_new p JOIN "Obligation" o ON o.id = p."A"));
    ELSIF TG_OP = 'DELETE' THEN
        PERFORM live_company_signal('obligations', array(
            SELECT o."companyId" FROM live_old p JOIN "Obligation" o ON o.id = p."A"));
    ELSE
        PERFORM live_company_signal('obligations', array(
            SELECT o."companyId" FROM live_new p JOIN "Obligation" o ON o.id = p."A"
            UNION SELECT o."companyId" FROM live_old p JOIN "Obligation" o ON o.id = p."A"));
    END IF;
    RETURN NULL;
END
$$;

-- Three triggers for each table, one for each event, as the other parts': a
-- trigger with transition tables handles one event, and none may name its
-- columns.
CREATE TRIGGER live_obligations_inserted AFTER INSERT ON "Obligation"
    REFERENCING NEW TABLE AS live_new FOR EACH STATEMENT EXECUTE FUNCTION live_obligations_changed();
CREATE TRIGGER live_obligations_updated AFTER UPDATE ON "Obligation"
    REFERENCING OLD TABLE AS live_old NEW TABLE AS live_new FOR EACH STATEMENT EXECUTE FUNCTION live_obligations_changed();
CREATE TRIGGER live_obligations_deleted AFTER DELETE ON "Obligation"
    REFERENCING OLD TABLE AS live_old FOR EACH STATEMENT EXECUTE FUNCTION live_obligations_changed();

CREATE TRIGGER live_obligation_people_inserted AFTER INSERT ON "_ObligationAssignees"
    REFERENCING NEW TABLE AS live_new FOR EACH STATEMENT EXECUTE FUNCTION live_obligation_people_changed();
CREATE TRIGGER live_obligation_people_updated AFTER UPDATE ON "_ObligationAssignees"
    REFERENCING OLD TABLE AS live_old NEW TABLE AS live_new FOR EACH STATEMENT EXECUTE FUNCTION live_obligation_people_changed();
CREATE TRIGGER live_obligation_people_deleted AFTER DELETE ON "_ObligationAssignees"
    REFERENCING OLD TABLE AS live_old FOR EACH STATEMENT EXECUTE FUNCTION live_obligation_people_changed();
