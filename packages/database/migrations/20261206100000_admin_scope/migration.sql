-- Hub staff: an admin account can be limited to the hub console. Every existing admin stays FULL.
CREATE TYPE "AdminScope" AS ENUM ('FULL', 'HUB');
ALTER TABLE "admins" ADD COLUMN "scope" "AdminScope" NOT NULL DEFAULT 'FULL';
