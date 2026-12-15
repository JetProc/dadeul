import { RoomPostInput } from '@dadeul/room-protocol';
import { BadRequestException } from '@nestjs/common';
import { ZodValidationPipe } from './zod-validation.pipe.js';

describe('ZodValidationPipe', () => {
  const pipe = new ZodValidationPipe(RoomPostInput);

  it('returns parsed data for valid input', () => {
    expect(pipe.transform({ room_id: 'r_1', text: 'hi' })).toEqual({ room_id: 'r_1', text: 'hi' });
  });

  it('throws BadRequestException with issue paths for invalid input', () => {
    try {
      pipe.transform({ room_id: 'r_1', text: '' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      const body = (error as BadRequestException).getResponse() as { issues: { path: string }[] };
      expect(body.issues[0]?.path).toBe('text');
    }
  });
});
