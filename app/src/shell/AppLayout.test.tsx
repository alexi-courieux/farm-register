// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { routes } from '@/routes';

function renderAt(path: string) {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

describe('app shell', () => {
  it('shows the empty herd page', () => {
    renderAt('/');
    expect(screen.getByRole('heading', { name: 'Your herd' })).toBeInTheDocument();
    expect(screen.getByText('No animals registered yet.')).toBeInTheDocument();
  });

  it('switches the interface to French', async () => {
    renderAt('/');
    await userEvent.click(screen.getByRole('button', { name: 'Français' }));
    expect(await screen.findByRole('heading', { name: 'Votre troupeau' })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('fr');
  });

  it('shows a not-found page with a way back', () => {
    renderAt('/nowhere');
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the herd' })).toHaveAttribute('href', '/');
  });
});
