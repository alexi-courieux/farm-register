// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/* oxlint-disable jsx-a11y/prefer-tag-over-role, jsx-a11y/no-noninteractive-element-to-interactive-role, jsx-a11y/click-events-have-key-events -- this file is the WAI-ARIA combobox/listbox pattern (a native <select> can't be drawn under a text field); the keys are handled by the text field, which keeps the focus. */
/**
 * A text field that offers values as you type, in a list drawn right under it. It replaces the
 * browser's `<datalist>`, which the phone's web view draws at odd places or not at all. Typing
 * still gives any text; a tap (or arrows and Enter) fills the field with a suggestion.
 */
import { useId, useState, type ComponentProps } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

interface Props extends Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'list'> {
  value: string;
  onChange: (value: string) => void;
  suggestions: readonly string[];
  /** How many to show at most (default 6). */
  max?: number;
}

/** The suggestions that fit what was typed: those containing it, without the one already typed. */
export function matchSuggestions(suggestions: readonly string[], typed: string, max = 6): string[] {
  const q = typed.trim().toLocaleLowerCase();
  return suggestions.filter((s) => s.toLocaleLowerCase() !== q && (!q || s.toLocaleLowerCase().includes(q))).slice(0, max);
}

export function SuggestInput({ value, onChange, suggestions, max = 6, id: givenId, className, onFocus, onBlur, onKeyDown, ...props }: Props) {
  const generated = useId();
  const id = givenId ?? generated;
  const listId = `${id}-suggestions`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const matches = matchSuggestions(suggestions, value, max);
  const shown = open && matches.length > 0;
  const pick = (v: string) => {
    onChange(v);
    setOpen(false);
    setActive(-1);
  };

  return (
    <div className="relative">
      <Input
        {...props}
        id={id}
        role="combobox"
        aria-expanded={shown}
        aria-controls={shown ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        value={value}
        className={className}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={(e) => {
          setOpen(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setOpen(false);
          setActive(-1);
          onBlur?.(e);
        }}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          if (e.defaultPrevented || !matches.length) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActive((a) => (a + 1) % matches.length);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => (a <= 0 ? matches.length - 1 : a - 1));
          } else if (e.key === 'Enter' && shown && active >= 0) {
            // Picks the highlighted suggestion instead of submitting the form.
            e.preventDefault();
            pick(matches[active] ?? value);
          } else if (e.key === 'Escape' && shown) {
            e.preventDefault();
            setOpen(false);
          }
        }}
      />
      {shown ? (
        <ul id={listId} role="listbox" className="absolute inset-x-0 top-full z-30 mt-1 max-h-64 overflow-auto rounded-xl border-2 border-input bg-card p-1 shadow-lg">
          {matches.map((m, i) => (
            <li
              key={m}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              // Keeps the focus in the field, so the tap isn't lost to the field closing the list first.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(m)}
              className={cn('flex min-h-11 cursor-pointer items-center rounded-lg px-3 py-2 text-base', i === active ? 'bg-secondary' : 'hover:bg-secondary')}
            >
              {m}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
