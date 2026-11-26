// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * "Scan the tag": a live camera scan (TagScanner), or a photo when the camera can't be opened
 * live, and the number read goes into a search field. The
 * number only fills the search: the farmer still picks the animal, since OCR can misread a digit
 * (ADR 0008). When several numbers were read, the one that matches an animal comes first and the
 * others are offered as buttons. Messages go away once the search is changed by hand.
 */
import type { AnimalState } from '@farm-register/core';
import { Camera, LoaderCircle } from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Notice } from '@/components/form';
import { Button } from '@/components/ui/button';
import { useFarm } from '@/data/farm-context';
import { searchAnimals } from './display';
import { readTagNumbers } from './read-tag';
import { TagScanner } from './TagScanner';

/** Give up after this long (a slow phone, a huge photo): typing the number is quicker. */
const TIME_LIMIT_MS = 20_000;

type Outcome = { kind: 'read'; number: string; others: string[] } | { kind: 'nothing' | 'failed'; query: string };

export function ReadTagButton({ animals, query, onRead }: { animals: readonly AnimalState[]; query: string; onRead: (number: string) => void }) {
  const { t } = useTranslation();
  const { registry } = useFarm();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const run = useRef(0);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();
  const [scanning, setScanning] = useState(false);
  const live = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
  // Only the ID formats of the species this farm keeps: a goat tag cut short at the edge of the
  // frame must not read as a valid cattle number.
  const formats = useMemo(() => {
    const kept = new Set(registry?.species.map((sp) => sp.id));
    return (registry?.identifierFormats ?? []).filter((f) => f.species.some((sp) => kept.has(sp)));
  }, [registry]);

  /** Fills the search with the best number: the first one that finds an animal, else the first. */
  const apply = (numbers: string[]) => {
    const best = numbers.find((n) => searchAnimals(animals, n, registry).length) ?? numbers[0];
    if (!best) {
      setOutcome({ kind: 'nothing', query });
      return;
    }
    onRead(best);
    setOutcome({ kind: 'read', number: best, others: numbers.filter((n) => n !== best).slice(0, 3) });
  };

  const read = async (photo: File) => {
    const mine = ++run.current;
    setBusy(true);
    setOutcome(undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<string[]>((resolve) => {
        timer = setTimeout(() => resolve([]), TIME_LIMIT_MS);
      });
      const numbers = await Promise.race([readTagNumbers(photo, formats), timeout]);
      if (mine !== run.current) return;
      apply(numbers);
    } catch {
      if (mine === run.current) setOutcome({ kind: 'failed', query });
    } finally {
      clearTimeout(timer);
      if (mine === run.current) setBusy(false);
    }
  };

  // Shown only while the search still holds what the reader left there.
  const current = outcome?.kind === 'read' ? (outcome.number === query || outcome.others.includes(query) ? outcome : undefined) : outcome?.query === query ? outcome : undefined;

  // The other readings, including the first choice once the farmer tapped another one.
  const alternatives = current?.kind === 'read' ? [current.number, ...current.others].filter((n) => n !== query) : [];

  return (
    <div className="space-y-2">
      <input
        ref={input}
        id={id}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const photo = e.target.files?.[0];
          e.target.value = '';
          if (photo) void read(photo);
        }}
      />
      <Button type="button" variant="outline" className="h-12 w-full gap-2 text-base" disabled={busy} aria-busy={busy}
        onClick={() => {
          setOutcome(undefined);
          if (live) setScanning(true);
          else input.current?.click();
        }}
      >
        {busy ? <LoaderCircle className="size-5 animate-spin" aria-hidden /> : <Camera className="size-5" aria-hidden />}
        {busy ? t('readTag.reading') : t('readTag.button')}
      </Button>
      {scanning ? (
        <TagScanner
          formats={formats}
          onDone={(numbers) => {
            setScanning(false);
            apply(numbers);
          }}
          onPhoto={() => {
            setScanning(false);
            input.current?.click();
          }}
          onCancel={() => setScanning(false)}
        />
      ) : null}
      {current?.kind === 'read' ? (
        <div className="space-y-2">
          <Notice tone="info">{t('readTag.read', { number: query })}</Notice>
          {alternatives.length ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">{t('readTag.others')}</span>
              {alternatives.map((n) => (
                <Button key={n} type="button" variant="secondary" className="h-12 min-w-12 text-base" onClick={() => onRead(n)}>
                  {n}
                </Button>
              ))}
            </div>
          ) : null}
        </div>
      ) : current ? (
        <Notice tone="error">{t(`readTag.${current.kind}`)}</Notice>
      ) : null}
    </div>
  );
}
