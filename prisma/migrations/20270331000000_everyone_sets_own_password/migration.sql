-- Everyone chooses a password with the new rules once (LATER_CHANGES_PLAN.md
-- §7.60, the owner's answer of 15 December): the company's people, Admins and
-- Super Admins alike, at their next sign-in. A client's people aren't asked:
-- their next password follows the rules, whenever they change it.
--
-- Signed out everywhere too (sessionVersion moved on, no session kept), so the
-- change is made from a fresh sign-in with the password they have now: the
-- forced change asks no current password of a session signed in after it was
-- set (UserService.update), and a session from before this, perhaps someone
-- else's, mustn't set a new password without it.
UPDATE "User" SET "mustChangePassword" = true, "sessionVersion" = "sessionVersion" + 1, "keptSession" = NULL;
UPDATE "SuperAdmin" SET "mustChangePassword" = true, "sessionVersion" = "sessionVersion" + 1, "keptSession" = NULL;
