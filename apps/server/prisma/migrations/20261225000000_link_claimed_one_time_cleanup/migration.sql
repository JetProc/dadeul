-- Spec 035: keep only the grant mapping for claimed links after 24h; clear one-time hashes/nonces.
ALTER TABLE "connection_links" ALTER COLUMN "secret_hash" DROP NOT NULL;
ALTER TABLE "connection_links" ALTER COLUMN "link_code_nonce" DROP NOT NULL;
