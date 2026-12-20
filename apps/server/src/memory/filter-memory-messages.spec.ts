import { describe, expect, it } from 'vitest';
import {
  HIDDEN_MEMORY_PLACEHOLDER,
  hideMemoryText,
  isMemoryHiddenText,
} from './filter-memory-messages.js';

describe('memory hidden text filter', () => {
  it('hides symbol and emoji-only memories as well as one-character memories', () => {
    expect(hideMemoryText('☕ 모임', ['☕'])).toBe(HIDDEN_MEMORY_PLACEHOLDER);
    expect(isMemoryHiddenText('☕ 모임', ['☕'])).toBe(true);
    expect(hideMemoryText('봄 모임', ['봄'])).toBe(HIDDEN_MEMORY_PLACEHOLDER);
  });

  it('keeps unrelated normal text unchanged and ignores whitespace-only values', () => {
    expect(hideMemoryText('정상 방 이름', ['☕'])).toBe('정상 방 이름');
    expect(isMemoryHiddenText('정상 방 이름', ['☕'])).toBe(false);
    expect(hideMemoryText('정상 방 이름', ['   '])).toBe('정상 방 이름');
  });
});
