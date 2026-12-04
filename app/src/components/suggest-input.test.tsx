// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { matchSuggestions, SuggestInput } from './suggest-input';

describe('matchSuggestions', () => {
  const names = ['Camille', 'Sam', 'Vera', 'Marc', 'Camillo'];
  it('offers everything for an empty field, up to the maximum', () => {
    expect(matchSuggestions(names, '', 3)).toEqual(['Camille', 'Sam', 'Vera']);
  });
  it('offers what contains the text, ignoring case, but not the exact text already typed', () => {
    expect(matchSuggestions(names, 'am')).toEqual(['Camille', 'Sam', 'Camillo']);
    expect(matchSuggestions(names, 'sam')).toEqual([]);
    expect(matchSuggestions(names, 'camill')).toEqual(['Camille', 'Camillo']);
  });
});

function Harness({ onSubmit = () => undefined }: { onSubmit?: () => void }) {
  const [value, setValue] = useState('');
  return (
    <form onSubmit={(e) => (e.preventDefault(), onSubmit())}>
      <label htmlFor="by">Given by</label>
      <SuggestInput id="by" value={value} onChange={setValue} suggestions={['Camille', 'Sam', 'Vera']} />
    </form>
  );
}

describe('SuggestInput', () => {
  it('shows the suggestions under the field on focus, and narrows them as you type', () => {
    render(<Harness />);
    const field = screen.getByRole('combobox', { name: 'Given by' });
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.focus(field);
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Camille', 'Sam', 'Vera']);
    fireEvent.change(field, { target: { value: 'ver' } });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Vera']);
  });

  it('fills the field when a suggestion is tapped, and closes the list', () => {
    render(<Harness />);
    const field = screen.getByRole('combobox', { name: 'Given by' });
    fireEvent.focus(field);
    fireEvent.click(screen.getByRole('option', { name: 'Sam' }));
    expect(field).toHaveValue('Sam');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('still takes any text, and closes on blur', () => {
    render(<Harness />);
    const field = screen.getByRole('combobox', { name: 'Given by' });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: 'A neighbour' } });
    expect(field).toHaveValue('A neighbour');
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.change(field, { target: { value: 'a' } });
    fireEvent.blur(field);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('works with the keyboard: arrows highlight, Enter picks instead of submitting, Escape closes', () => {
    let submitted = 0;
    render(<Harness onSubmit={() => submitted++} />);
    const field = screen.getByRole('combobox', { name: 'Given by' });
    fireEvent.focus(field);
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(screen.getByRole('option', { name: 'Sam', selected: true })).toBeTruthy();
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(field).toHaveValue('Sam');
    expect(submitted).toBe(0);
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
