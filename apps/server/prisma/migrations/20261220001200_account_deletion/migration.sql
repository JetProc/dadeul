CREATE TABLE account_deletions (
  account_hash TEXT PRIMARY KEY,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Applies to fresh withdrawals and to accounts removed during recovery.
CREATE FUNCTION record_account_deletion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO account_deletions(account_hash)
    VALUES (encode(sha256(convert_to(OLD.id, 'UTF8')), 'hex'))
    ON CONFLICT DO NOTHING;
  DELETE FROM delegation_cards WHERE user_id = OLD.id;
  DELETE FROM approvals WHERE owner_id = OLD.id;
  DELETE FROM request_responses WHERE user_id = OLD.id;
  DELETE FROM request_votes WHERE user_id = OLD.id;
  DELETE FROM social_auth_flows WHERE user_id = OLD.id;
  UPDATE rooms SET owner_id = NULL WHERE owner_id = OLD.id;
  UPDATE rooms SET forbidden_by_id = NULL WHERE forbidden_by_id = OLD.id;
  UPDATE messages SET mentions = array_remove(mentions, OLD.id) WHERE OLD.id = ANY(mentions);
  UPDATE scheduling_requests SET requester_id = 'deleted' WHERE requester_id = OLD.id;
  UPDATE request_candidates SET free = array_remove(free, OLD.id),
    tentative = array_remove(tentative, OLD.id), unavailable = array_remove(unavailable, OLD.id),
    unknown = array_remove(unknown, OLD.id)
    WHERE OLD.id = ANY(free || tentative || unavailable || unknown);
  RETURN OLD;
END;
$$;
CREATE TRIGGER account_deletion BEFORE DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION record_account_deletion();
