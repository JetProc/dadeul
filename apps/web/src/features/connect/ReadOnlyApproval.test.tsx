import { JOIN_MESSAGES } from '@dadeul/room-protocol';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CurrentLink } from '../../api/agents';
import { ReadOnlyApproval } from './ReadOnlyApproval';

const link: CurrentLink = {
  request_id: 'req-a',
  room_id: 'r1',
  room_name: '가족 모임',
  status: 'issued',
  expires_at: new Date(Date.now() + 600_000).toISOString(),
  user_code: '0042',
  existing_connection: null,
};

describe('ReadOnlyApproval (spec 035 US4.2)', () => {
  it('shows the room number, selected items, copy-prompt and approval button', () => {
    const togglePlan = vi.fn();
    const toggleMessages = vi.fn();
    const approve = vi.fn();
    const cancel = vi.fn();
    render(
      <ReadOnlyApproval
        link={link}
        includePlan
        includeMessages={false}
        onTogglePlan={togglePlan}
        onToggleMessages={toggleMessages}
        onApprove={approve}
        onCancel={cancel}
      />,
    );
    expect(screen.getByText('가족 모임')).toBeVisible();
    expect(screen.getByText('대상 방')).toBeVisible();
    // Sits inside the connect card as a stitched step, not as another nested card.
    expect(screen.getByText('가족 모임').closest('.felt-card')).toBeNull();
    expect(screen.getByLabelText('4자리 숫자')).toHaveTextContent('0042');
    expect(screen.getByRole('button', { name: JOIN_MESSAGES.read_only_approve })).toHaveClass(
      'felt-brand',
    );
    expect(screen.getByText(JOIN_MESSAGES.approve_prompt_b)).toBeVisible();
    expect(screen.getByText(JOIN_MESSAGES.number_guide)).toBeVisible();
    expect(screen.getByLabelText(JOIN_MESSAGES.include_plan)).toBeChecked();
    expect(screen.getByLabelText(JOIN_MESSAGES.include_messages)).not.toBeChecked();
    fireEvent.click(screen.getByLabelText(JOIN_MESSAGES.include_messages));
    expect(toggleMessages).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: JOIN_MESSAGES.read_only_approve }));
    expect(approve).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: JOIN_MESSAGES.reject }));
    expect(cancel).toHaveBeenCalled();
  });

  it('disables approval when no summary item is selected', () => {
    render(
      <ReadOnlyApproval
        link={link}
        includePlan={false}
        includeMessages={false}
        onTogglePlan={() => {}}
        onToggleMessages={() => {}}
        onApprove={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: JOIN_MESSAGES.read_only_approve })).toBeDisabled();
  });
});

it('shows the server room name and hides cancel when asked (used in the real approval flow)', () => {
  render(
    <ReadOnlyApproval
      link={link}
      includePlan
      includeMessages
      showCancel={false}
      onTogglePlan={() => {}}
      onToggleMessages={() => {}}
      onApprove={() => {}}
      onCancel={() => {}}
    />,
  );
  expect(screen.getByText('가족 모임')).toBeVisible();
  expect(screen.queryByRole('button', { name: JOIN_MESSAGES.reject })).not.toBeInTheDocument();
});
