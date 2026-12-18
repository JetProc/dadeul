-- Spec 035: serialize issuance per owner and keep at most one live link per account.
DELETE FROM "connection_links" AS older
USING "connection_links" AS newer
WHERE older."user_id" = newer."user_id"
  AND (older."created_at" < newer."created_at"
       OR (older."created_at" = newer."created_at" AND older."id" < newer."id"));

CREATE UNIQUE INDEX "connection_links_user_id_key" ON "connection_links"("user_id");
