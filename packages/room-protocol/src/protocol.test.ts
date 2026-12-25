import { describe, expect, it } from 'vitest';
import {
  DelegationCard,
  EventName,
  RoomEvent,
  RoomsListOutput,
  ToolInputSchemas,
  ToolName,
  WhoamiOutput,
} from './index.js';

const specExampleCard = {
  room_id: 'r_123',
  valid_until: '2026-12-22T00:00:00+09:00',
  availability: [
    { start: '2026-12-26T18:00+09:00', end: '2026-12-26T23:00+09:00', status: 'free' },
  ],
  busy_reasons: [{ start: '2026-12-24T18:00+09:00', end: '2026-12-24T22:00+09:00', title: '야근' }],
  food: { avoid: ['매운 음식'], like: ['일식'] },
  origin: { station: '강남역' },
  budget: { per_person_max: 40000 },
  standing_rules: ['확정 전에 나에게 물어볼 것'],
};

describe('DelegationCard', () => {
  it('accepts the example card from the product spec', () => {
    expect(DelegationCard.safeParse(specExampleCard).success).toBe(true);
  });

  it('accepts a minimal card with only room_id and valid_until', () => {
    const card = DelegationCard.parse({ room_id: 'r_1', valid_until: '2026-12-22T00:00+09:00' });
    expect(card.availability).toBeUndefined();
  });

  it('defaults missing food lists to empty arrays', () => {
    const card = DelegationCard.parse({ ...specExampleCard, food: { like: ['한식'] } });
    expect(card.food).toEqual({ avoid: [], like: ['한식'] });
  });

  it('rejects timestamps without a UTC offset', () => {
    const result = DelegationCard.safeParse({
      ...specExampleCard,
      valid_until: '2026-12-22T00:00',
    });
    expect(result.success).toBe(false);
  });

  it('rejects an interval whose end is not after its start', () => {
    const result = DelegationCard.safeParse({
      ...specExampleCard,
      availability: [
        { start: '2026-12-26T23:00+09:00', end: '2026-12-26T18:00+09:00', status: 'free' },
      ],
    });
    expect(result.success).toBe(false);
  });

  it('rejects unknown availability statuses and negative budgets', () => {
    expect(
      DelegationCard.safeParse({
        ...specExampleCard,
        availability: [{ ...specExampleCard.availability[0], status: 'busy' }],
      }).success,
    ).toBe(false);
    expect(
      DelegationCard.safeParse({ ...specExampleCard, budget: { per_person_max: -1 } }).success,
    ).toBe(false);
  });
});

describe('MCP tools', () => {
  it('whoami takes no input and answers only a display name and a provider (spec 022 FR-004)', () => {
    expect(ToolInputSchemas.whoami.safeParse({}).success).toBe(true);
    expect(
      WhoamiOutput.safeParse({ display_name: '민지', provider: 'claude', provider_verified: true })
        .success,
    ).toBe(true);
    expect(Object.keys(WhoamiOutput.shape).sort()).toEqual([
      'display_name',
      'provider',
      'provider_verified',
      'room_id',
      'tier',
    ]);
    expect(
      WhoamiOutput.safeParse({
        display_name: '민지',
        provider: 'dots',
        provider_verified: false,
        room_id: 'r1',
        tier: 'full',
      }).success,
    ).toBe(true);
  });

  it('defines an input schema for every tool name in the spec', () => {
    expect(Object.values(ToolName).sort()).toEqual([
      'approval.ask',
      'card.update',
      'context.read',
      'request.create',
      'request.list',
      'request.respond',
      'request.vote',
      'room.post',
      'room.read',
      'rooms.list',
      'whoami',
    ]);
    for (const name of Object.values(ToolName)) {
      expect(ToolInputSchemas[name]).toBeDefined();
    }
  });

  it('context.read takes one room and has no place for another person (spec 041 US7.2)', () => {
    const schema = ToolInputSchemas['context.read'];
    expect(schema.safeParse({ room_id: 'r' }).success).toBe(true);
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ room_id: 'r', user_id: 'u' }).success).toBe(false);
  });

  it('request.vote takes only a request and a candidate, no reasons (spec 024 US2.5)', () => {
    const schema = ToolInputSchemas['request.vote'];
    expect(schema.safeParse({ request_id: 'r', candidate_id: 'c' }).success).toBe(true);
    expect(schema.safeParse({ request_id: 'r', candidate_id: 'c', reason: '가능' }).success).toBe(
      false,
    );
    expect(schema.safeParse({ request_id: 'r' }).success).toBe(false);
  });

  it('request.create needs the whole form and who asked (spec 054 FR-001)', () => {
    const schema = ToolInputSchemas['request.create'];
    const input = {
      room_id: 'r_1',
      title: '송년회',
      date_from: '2026-12-26',
      date_to: '2026-12-28',
      duration_minutes: 120,
      time_zone: 'Asia/Seoul',
      asked_by_user: true,
    };
    expect(schema.safeParse(input).success).toBe(true);
    expect(schema.safeParse({ ...input, source_message_id: 'm_1' }).success).toBe(true);
    const { asked_by_user: _asked, ...silent } = input;
    expect(schema.safeParse(silent).success).toBe(false);
    expect(schema.safeParse({ ...input, asked_by_user: 'true' }).success).toBe(false);
    expect(schema.safeParse({ ...input, title: ' ' }).success).toBe(false);
    expect(schema.safeParse({ ...input, duration_minutes: 45 }).success).toBe(false);
    expect(schema.safeParse({ ...input, verified: true }).success).toBe(false);
  });

  it('validates room.post and card.update inputs', () => {
    expect(ToolInputSchemas['room.post'].safeParse({ room_id: 'r_1', text: '' }).success).toBe(
      false,
    );
    expect(
      ToolInputSchemas['card.update'].safeParse({ room_id: 'r_123', card: specExampleCard })
        .success,
    ).toBe(true);
  });

  it('requires request.respond answers to say something', () => {
    const schema = ToolInputSchemas['request.respond'];
    expect(schema.safeParse({ id: 'q_1', answer: {} }).success).toBe(false);
    expect(schema.safeParse({ id: 'q_1', answer: { place_opinion: '강남 근처' } }).success).toBe(
      true,
    );
  });

  it('only allows known external actions in approval.ask', () => {
    const schema = ToolInputSchemas['approval.ask'];
    const action = { kind: 'calendar.add', room_id: 'r_1', summary: '12/26 저녁 등록' };
    expect(schema.safeParse({ action }).success).toBe(true);
    expect(schema.safeParse({ action: { ...action, kind: 'send_email' } }).success).toBe(false);
  });

  it('returns only room ids and names from rooms.list', () => {
    const out = { rooms: [{ room_id: 'r_1', name: '주말 모임' }] };
    expect(RoomsListOutput.parse(out)).toEqual(out);
    expect(
      RoomsListOutput.parse({ rooms: [{ room_id: 'r_1', name: 'a', invite_code: 'x' }] }).rooms[0],
    ).toEqual({ room_id: 'r_1', name: 'a' });
    expect(RoomsListOutput.safeParse({ rooms: [{ room_id: '', name: 'a' }] }).success).toBe(false);
  });
});

describe('RoomEvent', () => {
  it('covers the three wake-up events', () => {
    expect(Object.values(EventName).sort()).toEqual([
      'request.created',
      'request.updated',
      'room.mention',
    ]);
  });

  it('parses events by their type discriminator', () => {
    const event = RoomEvent.parse({
      type: 'request.updated',
      room_id: 'r_1',
      occurred_at: '2026-12-15T21:00:00+09:00',
      request_id: 'q_1',
      status: 'voting',
    });
    expect(event.type).toBe('request.updated');
  });

  it('strips unknown fields so payload contents cannot leak through events', () => {
    const event = RoomEvent.parse({
      type: 'room.mention',
      room_id: 'r_1',
      occurred_at: '2026-12-15T21:00:00+09:00',
      message_id: 'm_1',
      text: 'secret message body',
    });
    expect(event).not.toHaveProperty('text');
  });
});
