-- CreateEnum
CREATE TYPE "AgentAuditKind" AS ENUM ('read', 'proxy_input', 'post', 'redacted', 'held', 'denied');

-- CreateTable
CREATE TABLE "agent_audit_entries" (
    "id" TEXT NOT NULL,
    "room_id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "kind" "AgentAuditKind" NOT NULL,
    "answerer" "MessageAuthorKind" NOT NULL,
    "refs" JSONB NOT NULL,
    "snapshot" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_audit_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agent_audit_entries_owner_id_room_id_created_at_idx" ON "agent_audit_entries"("owner_id", "room_id", "created_at");

-- CreateIndex
CREATE INDEX "agent_audit_entries_created_at_idx" ON "agent_audit_entries"("created_at");

-- AddForeignKey
ALTER TABLE "agent_audit_entries" ADD CONSTRAINT "agent_audit_entries_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_audit_entries" ADD CONSTRAINT "agent_audit_entries_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

