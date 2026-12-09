-- Whether people choosing an organisation during onboarding can find this
-- one by searching. Hidden organisations are joined by code or invitation.
ALTER TABLE "Organization" ADD COLUMN "listedInSearch" BOOLEAN NOT NULL DEFAULT true;
