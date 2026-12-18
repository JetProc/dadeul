-- Spec 017 US2.5: bind calendar.add approvals to the confirmed candidate and migrate legacy rows.
ALTER TABLE "approvals" ADD COLUMN "candidate_id" TEXT;

UPDATE "approvals" AS a
SET "candidate_id" = r."confirmed_id",
    "summary" = LEFT(r."title" || ' 캘린더에 추가 (' || c."start" || ' ~ ' || c."end" || ')', 300)
FROM "scheduling_requests" AS r
JOIN "request_candidates" AS c ON c."id" = r."confirmed_id"
WHERE a."request_id" = r."id"
  AND a."kind" = 'calendar.add'
  AND r."status" = 'confirmed'
  AND a."summary" = r."title" || ' 캘린더에 추가';
