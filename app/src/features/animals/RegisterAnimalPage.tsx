// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/form';
import { RegisterAnimalForm } from './RegisterAnimalForm';

export function RegisterAnimalPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // "Register animal no. …" from a search that found nothing brings the number along.
  const [params] = useSearchParams();
  return (
    <section>
      <PageHeader title={t('animals.registerTitle')} />
      <RegisterAnimalForm initial={{ national: params.get('national') ?? undefined, eid: params.get('eid') ?? undefined }} onSaved={(id) => navigate(`/animals/${id}`)} />
    </section>
  );
}
