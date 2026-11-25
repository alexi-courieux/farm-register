// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { RouteObject } from 'react-router';
import { HerdPage } from '@/features/herd/HerdPage';
import { AppLayout } from '@/shell/AppLayout';
import { NotFoundPage } from '@/shell/NotFoundPage';

export const routes: RouteObject[] = [
  {
    element: <AppLayout />,
    children: [
      { index: true, element: <HerdPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];
