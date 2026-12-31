import { describe, expect, it, vi } from 'vitest';
import { personalReply } from './personal-reply.js';

const request = { room_id: 'room', reply_to: 'message', text: '답변' };
function setup() {
  const prepare = vi.fn(async () => ({
    reply_id: '00000000-0000-4000-8000-000000000001',
    expires_at: new Date(Date.now() + 60000).toISOString(),
  }));
  const post = vi.fn(async () => ({ status: 'posted' as const, message_id: 'posted' }));
  const canSend = vi.fn(() => true);
  const send = personalReply(request, { prepare, post, canSend });
  return { prepare, post, canSend, send };
}
describe('062 caller boundaries', () => {
  it('US3.4 never silently downgrades or re-prepares during mixed deployment or rollback', async () => {
    const a = setup();
    a.canSend.mockReturnValueOnce(false);
    expect(await a.send()).toBeUndefined();
    expect(await a.send()).toBeUndefined();
    expect(a.prepare).not.toHaveBeenCalled();
    expect(a.post).not.toHaveBeenCalled();
    const b = setup();
    b.prepare.mockRejectedValueOnce(new Error('unsupported'));
    await expect(b.send()).rejects.toThrow('unsupported');
    expect(await b.send()).toBeUndefined();
    expect(b.prepare).toHaveBeenCalledTimes(1);
    expect(b.post).not.toHaveBeenCalled();
  });
  it('US3.5 drops a late prepare after an account or tab change and refuses to guess the outcome', async () => {
    const first = setup(),
      second = setup();
    first.canSend.mockReturnValueOnce(true).mockReturnValue(false);
    second.canSend.mockReturnValue(false);
    await Promise.all([first.send(), second.send()]);
    expect(first.prepare).toHaveBeenCalledTimes(1);
    expect(second.prepare).not.toHaveBeenCalled();
    expect(first.post).not.toHaveBeenCalled();
    expect(second.post).not.toHaveBeenCalled();
  });
  it('US1.2 sends once per shared decision, never automatically retries a lost result', async () => {
    const c = setup();
    c.post.mockRejectedValueOnce(new Error('lost'));
    await expect(Promise.all([c.send(), c.send()])).rejects.toThrow('lost');
    expect(c.prepare).toHaveBeenCalledTimes(1);
    expect(c.post).toHaveBeenCalledTimes(1);
    expect(await c.send()).toMatchObject({ status: 'posted' });
    expect(c.post.mock.calls[0]).toEqual(c.post.mock.calls[1]);
    expect(c.prepare).toHaveBeenCalledTimes(1);
  });
});
