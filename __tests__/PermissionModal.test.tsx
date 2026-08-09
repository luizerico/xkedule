import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import PermissionModal from '@/components/ui/PermissionModal';

jest.mock('@/lib/apiUtils', () => ({
  apiGet: jest.fn(async (url: string) => {
    if (String(url).includes('/permissions/acl')) {
      return { entries: [] };
    }
    return {
      classes: [
        {
          resourceType: 'COMPANY',
          label: 'Companies',
          objects: [
            { id: 'c1', name: 'Acme Cleaners', label: 'Acme Cleaners' },
            { id: 'c2', name: 'Beta Maids', label: 'Beta Maids' },
          ],
        },
      ],
      users: [{ id: 'u1', name: 'alice', label: 'alice' }],
      groups: [{ id: 'g1', name: 'editors', label: 'editors' }],
    };
  }),
  apiPost: jest.fn(async () => ({ message: 'ok' })),
}));

const { apiPost } = jest.requireMock('@/lib/apiUtils');

describe('PermissionModal Component', () => {
  const mockOnClose = jest.fn();
  const mockOnApplied = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders Windows-style asset permission dialog', async () => {
    render(
      <PermissionModal isOpen={true} onClose={mockOnClose} onApplied={mockOnApplied} />
    );

    expect(screen.getByRole('heading', { name: /asset permissions/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/object type/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^view$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/full control/i)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('Acme Cleaners')).toBeInTheDocument();
    });
  });

  it('requires selecting assets before apply', async () => {
    render(
      <PermissionModal isOpen={true} onClose={mockOnClose} onApplied={mockOnApplied} />
    );

    await waitFor(() => expect(screen.getByText('Acme Cleaners')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /^apply$/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(/select one or more assets/i);
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('applies ACL for selected assets and users', async () => {
    render(
      <PermissionModal
        isOpen={true}
        onClose={mockOnClose}
        onApplied={mockOnApplied}
        initialResourceType="COMPANY"
      />
    );

    await waitFor(() => expect(screen.getByText('Acme Cleaners')).toBeInTheDocument());
    fireEvent.click(screen.getByLabelText(/acme cleaners/i));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /add user/i })).not.toBeDisabled()
    );
    fireEvent.click(screen.getByRole('button', { name: /add user/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^alice$/i }));
    await screen.findByRole('option', { name: /alice/i });
    fireEvent.click(screen.getByRole('button', { name: /^apply$/i }));

    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith(
        '/permissions/acl',
        expect.objectContaining({
          resourceType: 'COMPANY',
          allObjects: false,
          objects: [expect.objectContaining({ id: 'c1' })],
          entries: [
            expect.objectContaining({
              principalType: 'USER',
              principalId: 'u1',
              scopes: ['VIEW'],
            }),
          ],
        })
      );
      expect(
        apiPost.mock.calls.every(([url]) => !/\/groups\/.+\/permissions/.test(String(url)))
      ).toBe(true);
    });
    expect(mockOnClose).toHaveBeenCalled();
    expect(mockOnApplied).toHaveBeenCalled();
  });
});
