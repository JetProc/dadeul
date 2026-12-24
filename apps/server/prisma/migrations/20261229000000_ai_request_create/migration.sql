-- AlterEnum
ALTER TYPE "AgentAuditKind" ADD VALUE 'request_create';

-- AlterTable
ALTER TABLE "approvals" ADD COLUMN     "payload" JSONB;

-- AlterTable
ALTER TABLE "scheduling_requests" ADD COLUMN     "source_message_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "scheduling_requests_source_message_id_key" ON "scheduling_requests"("source_message_id");
