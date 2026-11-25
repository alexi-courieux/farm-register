// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { FarmProvider } from './data/farm-context';
import { FarmStore } from './data/farm-store';
import { IndexedDbFileStore } from './data/files';
import { BUILT_IN_MODULES } from './data/modules';
import { openSqlJs } from './data/sql';
import './i18n';
import { registerModuleStrings } from './i18n/modules';
import './index.css';
import { routes } from './routes';

registerModuleStrings(BUILT_IN_MODULES);

const store = new FarmStore({ openDb: (data) => openSqlJs(data, wasmUrl), files: new IndexedDbFileStore(), modules: BUILT_IN_MODULES });
void store.init();

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <FarmProvider store={store}>
      <RouterProvider router={createBrowserRouter(routes)} />
    </FarmProvider>
  </StrictMode>,
);
