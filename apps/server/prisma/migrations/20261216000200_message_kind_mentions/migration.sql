-- CreateEnum
CREATE TYPE "MessageKind" AS ENUM ('chat', 'request', 'vote', 'confirmation', 'system');

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "kind" "MessageKind" NOT NULL DEFAULT 'chat',
ADD COLUMN     "mentions" TEXT[] DEFAULT ARRAY[]::TEXT[];

