// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** One-tap reasons for a correction or a strike-out; the text stays editable. */
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';

const REASONS = ['typo', 'wrongAnimal', 'wrongDate', 'duplicate'] as const;

export function ReasonChips({ onPick }: { onPick: (text: string) => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap gap-2 pb-1">
      {REASONS.map((r) => (
        <Button key={r} type="button" variant="secondary" className="h-11" onClick={() => onPick(t(`reasons.${r}`))}>
          {t(`reasons.${r}`)}
        </Button>
      ))}
    </div>
  );
}
