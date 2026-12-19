ALTER TYPE "AgentAuditKind" ADD VALUE 'delegation_vote';

ALTER TABLE "rooms" ADD COLUMN "delegation_membership_version" INTEGER NOT NULL DEFAULT 0;

CREATE FUNCTION bump_delegation_membership_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "rooms"
  SET "delegation_membership_version" = "delegation_membership_version" + 1
  WHERE id = CASE WHEN TG_OP = 'INSERT' THEN NEW.room_id ELSE OLD.room_id END;
  RETURN NULL;
END;
$$;

CREATE TRIGGER room_members_delegation_version
AFTER INSERT OR DELETE ON "room_members"
FOR EACH ROW EXECUTE FUNCTION bump_delegation_membership_version();

CREATE TABLE "vote_delegations" (
  "id" TEXT NOT NULL,
  "room_id" TEXT NOT NULL,
  "owner_id" TEXT NOT NULL,
  "request_id" TEXT NOT NULL,
  "session_id" TEXT NOT NULL,
  "candidate_id" TEXT NOT NULL,
  "membership_version" INTEGER NOT NULL,
  "card_version" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "approved" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "vote_delegations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "vote_delegations_room_id_owner_id_request_id_approved_key"
ON "vote_delegations"("room_id", "owner_id", "request_id", "approved");

CREATE INDEX "vote_delegations_expires_at_idx" ON "vote_delegations"("expires_at");

ALTER TABLE "vote_delegations" ADD CONSTRAINT "vote_delegations_room_id_owner_id_fkey"
FOREIGN KEY ("room_id", "owner_id") REFERENCES "room_members"("room_id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "vote_delegations" ADD CONSTRAINT "vote_delegations_request_id_fkey"
FOREIGN KEY ("request_id") REFERENCES "scheduling_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
