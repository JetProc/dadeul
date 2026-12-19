CREATE TYPE "DirectoryReviewPortal" AS ENUM ('claude', 'chatgpt');

-- Existing sessions deliberately do not gain reviewer provenance.
ALTER TABLE "sessions" ADD COLUMN "review_portal" "DirectoryReviewPortal";
