-- Spec account-deletion-recovery (#335): server notices stop naming a withdrawn person, and the
-- polls they left open are cancelled.

-- Whom a server notice names. Server-internal; emptied when that account is deleted.
ALTER TABLE "messages" ADD COLUMN "subject_user_id" TEXT;
ALTER TABLE "messages" ADD CONSTRAINT "messages_subject_user_id_fkey"
  FOREIGN KEY ("subject_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The name a fixed notice starts with, or NULL for any other text. Only for server-written rows.
CREATE FUNCTION server_notice_name(body TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT substring(body FROM '^(.*)(?:의 AI가 아직 확인하지 않았어요|의 AI가 확인 중이에요|에게 직접 확인이 필요해요| 님의 AI가 방 전체 대화를 읽도록 설정했어요\.)$')
$$;

-- The same for "{name}의 AI가 대신 약속 요청: {title}". The title is kept.
CREATE FUNCTION agent_request_name(body TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT substring(body FROM '^(.*?)의 AI가 대신 약속 요청: ')
$$;

CREATE FUNCTION without_notice_name(body TEXT, name TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT '알 수 없음' || substr(body, char_length(name) + 1)
$$;

-- The message id is derived from the request, so the server can find and deliver the notice.
CREATE FUNCTION cancel_open_requests(requester TEXT) RETURNS void LANGUAGE sql AS $$
  WITH cancelled AS (
    UPDATE scheduling_requests SET status = 'cancelled', closed_at = now() AT TIME ZONE 'UTC'
      WHERE requester_id = requester AND status IN ('open', 'voting')
      RETURNING id, room_id, title
  )
  INSERT INTO messages (id, room_id, author_kind, kind, text, created_at)
    SELECT 'request-cancelled-' || id, room_id, 'system', 'system',
      '확정할 사람이 없어 약속 투표를 취소했어요: ' || title, now() AT TIME ZONE 'UTC'
    FROM cancelled
$$;

CREATE OR REPLACE FUNCTION record_account_deletion() RETURNS trigger LANGUAGE plpgsql AS $$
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
  UPDATE messages SET text = without_notice_name(text, server_notice_name(text))
    WHERE subject_user_id = OLD.id AND server_notice_name(text) IS NOT NULL;
  UPDATE messages SET text = without_notice_name(text, agent_request_name(text))
    WHERE user_id = OLD.id AND author_kind = 'agent' AND kind = 'request'
      AND agent_request_name(text) IS NOT NULL;
  PERFORM cancel_open_requests(OLD.id);
  UPDATE scheduling_requests SET requester_id = 'deleted' WHERE requester_id = OLD.id;
  UPDATE request_candidates SET free = array_remove(free, OLD.id),
    tentative = array_remove(tentative, OLD.id), unavailable = array_remove(unavailable, OLD.id),
    unknown = array_remove(unknown, OLD.id)
    WHERE OLD.id = ANY(free || tentative || unavailable || unknown);
  RETURN OLD;
END;
$$;

-- Notices stored before this migration. Removing a name cannot be undone, so it needs evidence
-- that the person withdrew: withdrawal takes only that account out of `mentions`, while someone
-- who renamed themselves or left the room stays in them.
CREATE TEMP TABLE stored_notices AS
  SELECT id, room_id, server_notice_name(text) AS name FROM messages
    WHERE author_kind = 'system' AND kind = 'system' AND server_notice_name(text) IS NOT NULL;

-- Accounts of the room that use the name now.
CREATE TEMP TABLE notice_namesakes AS
  SELECT n.id, min(u.id) AS user_id, count(*) AS people
    FROM stored_notices n JOIN users u ON u.display_name = n.name
    WHERE EXISTS (SELECT 1 FROM room_members r WHERE r.room_id = n.room_id AND r.user_id = u.id)
      OR EXISTS (SELECT 1 FROM messages w
        WHERE w.room_id = n.room_id AND (w.user_id = u.id OR u.id = ANY(w.mentions)))
    GROUP BY n.id;

-- People's messages that call "@name", with the mentioned accounts the text does not show under
-- their current name: someone who used the name before.
CREATE TEMP TABLE notice_callers AS
  SELECT n.id, min(u.id) AS user_id, count(DISTINCT u.id) AS people
    FROM stored_notices n
    JOIN messages q ON q.room_id = n.room_id AND q.author_kind = 'human'
      AND strpos(q.text, '@' || n.name) > 0
    LEFT JOIN users u ON u.id = ANY(q.mentions)
      AND (u.display_name IS NULL OR strpos(q.text, '@' || u.display_name) = 0)
    WHERE n.id NOT IN (SELECT id FROM notice_namesakes)
    GROUP BY n.id;

UPDATE messages m SET subject_user_id = found.user_id
  FROM (SELECT * FROM notice_namesakes UNION ALL SELECT * FROM notice_callers) found
  WHERE m.id = found.id AND found.people = 1;
UPDATE messages m SET text = without_notice_name(m.text, server_notice_name(m.text))
  FROM notice_callers c WHERE m.id = c.id AND c.people = 0;

DROP TABLE stored_notices, notice_namesakes, notice_callers;

-- An agent message loses its author only when the account is deleted.
UPDATE messages SET text = without_notice_name(text, agent_request_name(text))
  WHERE user_id IS NULL AND author_kind = 'agent' AND kind = 'request'
    AND agent_request_name(text) IS NOT NULL;

SELECT cancel_open_requests('deleted');
