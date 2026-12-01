-- The role a requester asks for when requesting access (a passenger role
-- or driver). The approving admin can still choose a different one.
ALTER TABLE "AccessRequest" ADD COLUMN "requestedRole" "MemberRole";
