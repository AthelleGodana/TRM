-- Email + password sign-in. Only passwords set through the new flow (by an
-- organisation admin, or by the user) count; legacy password hashes from
-- the old username login stay unusable for email sign-in.
ALTER TABLE "User" ADD COLUMN "passwordSetAt" TIMESTAMP(3);
