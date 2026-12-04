// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Small form building blocks. Native controls on purpose: big, familiar and reliable on phones. */
import { Check, CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode, type SelectHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export function Field({ label, help, error, required, children, htmlFor }: { label: string; help?: string; error?: string; required?: boolean; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-base font-medium">
        {label}
        {required ? <span aria-hidden="true"> *</span> : null}
      </label>
      {children}
      {help ? <p className="text-sm text-muted-foreground">{help}</p> : null}
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function NativeSelect({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'h-12 w-full rounded-lg border-2 border-input bg-card px-3 text-base text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none disabled:opacity-50',
        className,
      )}
      {...props}
    >
      {children}
    </select>
  );
}

export function CheckboxRow({ label, checked, onChange, description }: { label: string; checked: boolean; onChange: (checked: boolean) => void; description?: string }) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex min-h-12 cursor-pointer items-start gap-3 rounded-lg px-1 py-2.5">
      <input id={id} type="checkbox" className="mt-0.5 size-6 shrink-0 accent-primary" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="block text-base">{label}</span>
        {description ? <span className="block text-sm text-muted-foreground">{description}</span> : null}
      </span>
    </label>
  );
}

/** A message in a box. The icon says the tone too, so it never rests on colour alone. */
/**
 * `reveal`: scrolls the notice into view whenever the value changes (a failed Save on a long form,
 * where the farmer is looking at the Save button far below the error).
 */
export function Notice({ tone = 'info', children, reveal }: { tone?: 'info' | 'success' | 'warning' | 'error'; children: ReactNode; reveal?: unknown }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (reveal !== undefined) ref.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [reveal]);
  const { styles, Icon } = {
    info: { styles: 'border-border bg-muted text-foreground', Icon: Info },
    success: { styles: 'border-success/30 bg-success-soft text-success-soft-foreground', Icon: CircleCheck },
    warning: { styles: 'border-warning/40 bg-warning-soft text-warning-soft-foreground', Icon: TriangleAlert },
    error: { styles: 'border-destructive/40 bg-destructive-soft text-destructive-soft-foreground', Icon: CircleAlert },
  }[tone];
  return (
    <div ref={ref} role={tone === 'error' ? 'alert' : 'status'} className={cn('flex gap-3 rounded-xl border px-4 py-3 text-base', styles)}>
      <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

/**
 * A short choice as big buttons (sex, direction): one tap, readable in sunlight, easy with
 * gloves. Native radio buttons underneath, so it works with the keyboard and screen readers.
 */
export function ChoiceButtons({
  legend,
  name,
  options,
  value,
  onChange,
  required,
  error,
}: {
  legend: string;
  name?: string;
  options: readonly { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  error?: string;
}) {
  const fallback = useId();
  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1.5 block text-base font-medium">
        {legend}
        {required ? <span aria-hidden="true"> *</span> : null}
      </legend>
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(options.length, 3)}, minmax(0, 1fr))` }}>
        {options.map((o) => (
          <label
            key={o.value}
            className="group relative flex min-h-12 items-center justify-center gap-1.5 rounded-lg border-2 border-input bg-card px-2 text-center text-base font-medium has-checked:border-primary has-checked:bg-primary has-checked:font-semibold has-checked:text-primary-foreground has-focus-visible:ring-[3px] has-focus-visible:ring-ring has-focus-visible:ring-offset-2 has-focus-visible:ring-offset-background"
          >
            <input type="radio" name={name ?? fallback} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} className="absolute inset-0 size-full cursor-pointer appearance-none opacity-0" />
            <Check aria-hidden="true" className="hidden size-5 shrink-0 group-has-checked:block" />
            {o.label}
          </label>
        ))}
      </div>
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

/**
 * The buttons that end a form. One rule everywhere: the main action (Save) comes first and
 * stands out; other actions (Save and next, Cancel) follow as outline buttons.
 * - Phones: one row in a bar that stays at the bottom of the screen, above the tab bar, so Save
 *   is always under the thumb, even on a long form. The main action is the wider one.
 * - Wider screens: a row at the end of the form, the main action on the left where the eye
 *   lands after the last field.
 * Short forms (a few fields, in a settings card, or on a screen without the tab bar) pass
 * `sticky={false}`: same row, at the end of the form. The main action is `size="lg"`, the others
 * the normal size. Exception: one field and its button on one line (Find, a new group's name)
 * use a normal-size button, level with the field.
 * Destructive actions never go here; they get their own confirmation (Cancel, then the action).
 */
export function FormActions({ children, sticky = true }: { children: ReactNode; sticky?: boolean }) {
  return (
    <div
      className={cn(
        'flex gap-2 *:min-w-0 *:flex-1 *:first:flex-[1.4] sm:flex-wrap sm:items-center sm:*:flex-none sm:*:first:flex-none',
        sticky &&
          'sticky bottom-[calc(4.5rem+var(--safe-bottom))] z-[5] -mx-4 border-t bg-background px-4 py-3 sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0',
      )}
    >
      {children}
    </div>
  );
}
