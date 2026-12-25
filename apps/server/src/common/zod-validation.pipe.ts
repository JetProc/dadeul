import { BadRequestException, type PipeTransform } from '@nestjs/common';
import type { z } from 'zod';

/**
 * Validates and parses input with a zod schema, usually one from `@dadeul/room-protocol` so the
 * server and clients share one definition.
 *
 * @example
 *   @Post() create(@Body(new ZodValidationPipe(RoomPostInput)) body: RoomPostInput) {}
 */
export class ZodValidationPipe<S extends z.ZodType> implements PipeTransform<unknown, z.infer<S>> {
  /** Pass a function when a server switch decides the schema for each request. */
  constructor(private readonly schema: S | (() => S)) {}

  transform(value: unknown): z.infer<S> {
    const result = (typeof this.schema === 'function' ? this.schema() : this.schema).safeParse(
      value,
    );
    if (!result.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    return result.data;
  }
}
