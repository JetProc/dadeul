import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AiAvatar } from '../../components/AiAvatar';
import { ServiceIcon, serviceIconKey } from './ServiceIcon';

describe('ServiceIcon', () => {
  it('maps real assistant names to their own app icons', () => {
    expect(serviceIconKey('Claude')).toBe('claude');
    expect(serviceIconKey('ChatGPT')).toBe('chatgpt');
    expect(serviceIconKey('OpenAI')).toBe('chatgpt');
    expect(serviceIconKey('Gemini')).toBe('gemini');
    expect(serviceIconKey('피클')).toBe('pickle');
    expect(serviceIconKey('뮤즈')).toBe('muse');
    expect(serviceIconKey('듀엣')).toBe('duet');
    expect(serviceIconKey('스파크')).toBe('spark');
    expect(serviceIconKey('닷츠')).toBe('dots');
  });

  it('shows each service app icon and falls back to an initial for unknown services', () => {
    const { container, rerender } = render(<ServiceIcon service="ChatGPT" size={40} />);
    expect(container.querySelector('img[data-service="chatgpt"]')).toHaveAttribute(
      'src',
      '/service-icons/chatgpt.png',
    );
    rerender(<ServiceIcon service="듀엣" size={40} />);
    expect(container.querySelector('img[data-service="duet"]')).toHaveAttribute(
      'src',
      '/service-icons/claude.png',
    );
    rerender(<ServiceIcon service="키링" size={40} />);
    expect(container.querySelector('img[data-service="keyring"]')).toHaveAttribute(
      'src',
      '/service-icons/keyring.png',
    );
    rerender(<ServiceIcon service="Zeta" size={40} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toBe('Z');
  });

  it('badges an AI avatar with the provider icon only when the provider is known', () => {
    const { container, rerender } = render(<AiAvatar service="Claude" />);
    expect(
      container.querySelector('[data-ai-service="claude"] img[data-service="claude"]'),
    ).not.toBeNull();
    rerender(<AiAvatar service="Zeta" />);
    expect(container.querySelector('[data-ai-service]')).toBeNull();
    rerender(<AiAvatar />);
    expect(container.querySelector('[data-service]')).toBeNull();
  });
});
