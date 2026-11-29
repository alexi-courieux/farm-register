// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { RouteObject } from 'react-router';
import { AnimalDetailPage } from '@/features/animals/AnimalDetailPage';
import { AnimalListPage } from '@/features/animals/AnimalListPage';
import { RegisterAnimalPage } from '@/features/animals/RegisterAnimalPage';
import { HistoryPage } from '@/features/events/HistoryPage';
import { RecordEventPage } from '@/features/events/RecordEventPage';
import { ExportsPage } from '@/features/exports/ExportsPage';
import { GroupsPage } from '@/features/groups/GroupsPage';
import { ImportPage } from '@/features/import/ImportPage';
import { HerdPage } from '@/features/herd/HerdPage';
import { PartiesPage } from '@/features/parties/PartiesPage';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { MembersPage } from '@/features/sync/MembersPage';
import { ReviewPage } from '@/features/sync/ReviewPage';
import { FarmsPage } from '@/features/sync/SyncSection';
import { AppGate } from '@/shell/AppGate';
import { MorePage } from '@/shell/AppLayout';
import { ModuleTabPage } from '@/shell/ModuleTabPage';
import { SubjectPage } from './shell/SubjectPage';
import { NotFoundPage } from '@/shell/NotFoundPage';

export const routes: RouteObject[] = [
  {
    element: <AppGate />,
    children: [
      { index: true, element: <HerdPage /> },
      { path: 'animals', element: <AnimalListPage /> },
      { path: 'animals/new', element: <RegisterAnimalPage /> },
      { path: 'animals/:id', element: <AnimalDetailPage /> },
      { path: 'groups', element: <GroupsPage /> },
      { path: 'import', element: <ImportPage /> },
      { path: 'exports', element: <ExportsPage /> },
      { path: 'contacts', element: <PartiesPage /> },
      { path: 'history', element: <HistoryPage /> },
      { path: 'record', element: <RecordEventPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: 'members', element: <MembersPage /> },
      { path: 'review', element: <ReviewPage /> },
      { path: 'farms', element: <FarmsPage /> },
      { path: 'more', element: <MorePage /> },
      { path: 'm/:moduleId/:tabId', element: <ModuleTabPage /> },
      { path: 's/:kind/:id', element: <SubjectPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];
