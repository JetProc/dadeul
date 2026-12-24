CREATE TABLE profile_photo_deletions (
  photo_hash TEXT PRIMARY KEY,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Covers removal, replacement (the photo ID changes) and account withdrawal (cascade).
CREATE FUNCTION record_profile_photo_deletion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO profile_photo_deletions(photo_hash)
    VALUES (encode(sha256(convert_to(OLD.id, 'UTF8')), 'hex'))
    ON CONFLICT DO NOTHING;
  RETURN NULL;
END;
$$;
CREATE TRIGGER profile_photo_deletion AFTER DELETE ON profile_photos
  FOR EACH ROW EXECUTE FUNCTION record_profile_photo_deletion();
CREATE TRIGGER profile_photo_replacement AFTER UPDATE ON profile_photos
  FOR EACH ROW WHEN (OLD.id IS DISTINCT FROM NEW.id)
  EXECUTE FUNCTION record_profile_photo_deletion();
