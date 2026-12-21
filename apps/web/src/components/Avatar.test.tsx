import { render, screen } from '@testing-library/react';
import { Avatar } from './Avatar';

describe('Avatar', () => {
  it('shows the felt person with the person color and an accessible name', () => {
    render(<Avatar name="준호" tone={2} />);
    const avatar = screen.getByRole('img', { name: '준호' });
    expect(avatar).toHaveTextContent('');
    expect(avatar.querySelector('svg circle')).toBeInTheDocument();
    expect(avatar).toHaveClass('felt-person-avatar', 'bg-person-2');
  });

  it('adds the service dot for an AI', () => {
    render(<Avatar name="하은" tone={4} service="duet" label="하은의 AI (Duet)" />);
    const avatar = screen.getByRole('img', { name: '하은의 AI (Duet)' });
    expect(avatar.querySelector('[data-service="duet"]')).toHaveClass('bg-duet');
  });

  it('greys out absent members and can be hidden from assistive tech', () => {
    const { container } = render(<Avatar name="서연" tone={3} absent decorative />);
    const avatar = container.firstElementChild;
    expect(avatar).toHaveClass('bg-absent');
    expect(avatar).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });
});
