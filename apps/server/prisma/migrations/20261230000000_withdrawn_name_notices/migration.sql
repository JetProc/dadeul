-- Spec account-deletion-recovery (#335): server notices stop naming a withdrawn person, and the
-- polls they left open are cancelled when nobody is left to confirm them.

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

-- Cancels open polls whose requester withdrew ('deleted') in rooms without an owner: nobody may
-- confirm or cancel them (017 S-01). Like a manual cancel, it also ends vote delegations and
-- records that for their owners. Returns the notice ids, 'request-cancelled-' and the request id.
CREATE FUNCTION cancel_unconfirmable_requests() RETURNS SETOF TEXT LANGUAGE sql AS $$
  WITH cancelled AS (
    UPDATE scheduling_requests s SET status = 'cancelled', closed_at = now() AT TIME ZONE 'UTC'
      FROM rooms r
      WHERE r.id = s.room_id AND r.owner_id IS NULL
        AND s.requester_id = 'deleted' AND s.status IN ('open', 'voting')
      RETURNING s.id, s.room_id, s.title
  ), ended AS (
    DELETE FROM vote_delegations d USING cancelled c WHERE d.request_id = c.id RETURNING d.*
  ), audited AS (
    INSERT INTO agent_audit_entries (id, room_id, owner_id, kind, answerer, refs, snapshot, created_at)
      SELECT gen_random_uuid()::text, room_id, owner_id, 'delegation_vote', 'proxy',
        jsonb_build_object('delegationId', id, 'requestId', request_id,
          'cardVersion', to_char(card_version, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'membershipVersion', membership_version),
        '{"stage": "invalidated"}', now() AT TIME ZONE 'UTC'
      FROM ended
  )
  INSERT INTO messages (id, room_id, author_kind, kind, text, created_at)
    SELECT 'request-cancelled-' || id, room_id, 'system', 'system',
      '확정할 사람이 없어 약속 투표를 취소했어요: ' || title, now() AT TIME ZONE 'UTC'
    FROM cancelled
    RETURNING id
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
  UPDATE scheduling_requests SET requester_id = 'deleted' WHERE requester_id = OLD.id;
  PERFORM cancel_unconfirmable_requests();
  UPDATE request_candidates SET free = array_remove(free, OLD.id),
    tentative = array_remove(tentative, OLD.id), unavailable = array_remove(unavailable, OLD.id),
    unknown = array_remove(unknown, OLD.id)
    WHERE OLD.id = ANY(free || tentative || unavailable || unknown);
  RETURN OLD;
END;
$$;

-- Notices stored before this migration. If exactly one account of the room (a member, or someone
-- who wrote there) uses the name now, the notice is linked to it. Every other text stays as it
-- is: it may name someone who is still here under another name.
UPDATE messages m SET subject_user_id = named.user_id
  FROM (
    SELECT n.id, min(u.id) AS user_id
      FROM messages n JOIN users u ON u.display_name = server_notice_name(n.text)
      WHERE n.author_kind = 'system' AND n.kind = 'system'
        AND (EXISTS (SELECT 1 FROM room_members r WHERE r.room_id = n.room_id AND r.user_id = u.id)
          OR EXISTS (SELECT 1 FROM messages w WHERE w.room_id = n.room_id AND w.user_id = u.id))
      GROUP BY n.id HAVING count(*) = 1
  ) named
  WHERE m.id = named.id;

-- An agent message loses its author only when the account is deleted, so this name is certain.
UPDATE messages SET text = without_notice_name(text, agent_request_name(text))
  WHERE user_id IS NULL AND author_kind = 'agent' AND kind = 'request'
    AND agent_request_name(text) IS NOT NULL;

SELECT cancel_unconfirmable_requests();
