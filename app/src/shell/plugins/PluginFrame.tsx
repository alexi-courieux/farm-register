// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Runs a module's plugin code in a sandboxed iframe (Phase 7): an opaque origin (no
 * `allow-same-origin`, so no access to the app's storage or cookies), a policy with no network
 * at all, and one MessagePort to the app, through which every call is checked (host.ts).
 */
import type { ModuleManifest } from '@farm-register/module-sdk';
import type { ConnectMessage, RpcRequest } from '@farm-register/module-sdk/rpc-client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Notice } from '@/components/form';
import { useCan, useFarm, useFarmStore } from '@/data/farm-context';
import { useTheme, type Theme } from '@/lib/theme';
import { useWarningText } from '@/shell/Flash';
import { animalTitle } from '@/features/animals/display';
import { handleRpc, type HostContext } from './host';

/** The page around the script. Inline script only, and nothing may be loaded from anywhere. */
function documentFor(code: string, theme: Theme): string {
  const safe = code.replace(/<\/script/gi, '<\\/script');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="color-scheme" content="${theme}"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; base-uri 'none'; form-action 'none'">
</head><body><script>${safe}</script></body></html>`;
}

export function PluginFrame({ manifest, entry, code, title }: { manifest: ModuleManifest; entry: string; code: string; title: string }) {
  const { i18n } = useTranslation();
  // A new theme reloads the page with it: a plugin gets its theme once, at connect.
  const theme = useTheme();
  const store = useFarmStore();
  const snapshot = useFarm();
  const can = useCan();
  const warningText = useWarningText();
  const navigate = useNavigate();
  const frame = useRef<HTMLIFrameElement>(null);
  const [toast, setToast] = useState<{ message: string; tone: 'info' | 'success' | 'warning' | 'error' }>();
  const [height, setHeight] = useState(560);
  // The latest state for requests that arrive later, without restarting the plugin.
  const ctxRef = useRef<HostContext | null>(null);
  useLayoutEffect(() => {
    ctxRef.current = {
      manifest,
      snapshot,
      can,
      warningText,
      append: (drafts) => store.appendEvents(drafts),
      toast: (message, tone) => setToast({ message, tone }),
      navigate: (to) => void navigate(to),
      animalTitle: (id) => {
        const s = snapshot.projection?.subjects.get(id);
        return s?.kind === 'animal' ? animalTitle(s, snapshot.registry) : undefined;
      },
    };
  });

  useEffect(() => {
    const iframe = frame.current;
    if (!iframe) return;
    const channel = new MessageChannel();
    // A few calls at a time: a plugin can't flood the app with work.
    let inFlight = 0;
    channel.port1.addEventListener('message', async (e: MessageEvent<RpcRequest>) => {
      const ctx = ctxRef.current;
      if (!ctx || typeof e.data?.id !== 'number') return;
      if (inFlight >= 4) {
        channel.port1.postMessage({ id: e.data.id, error: { code: 'busy', message: 'Too many calls at once' } });
        return;
      }
      inFlight++;
      try {
        channel.port1.postMessage(await handleRpc(e.data, ctx));
      } finally {
        inFlight--;
      }
    });
    channel.port1.start();
    const start = () => {
      const message: ConnectMessage = { type: 'farm-register:connect', protocol: 0, context: { moduleId: manifest.id, entry, language: i18n.resolvedLanguage ?? 'en', theme } };
      // The sandboxed page has an opaque origin: '*' is the only target that reaches it. Only
      // this iframe's window receives it, and the port is the only channel back.
      iframe.contentWindow?.postMessage(message, '*', [channel.port2]);
    };
    iframe.addEventListener('load', start, { once: true });
    const resize = () => setHeight(Math.max(480, Math.round(window.innerHeight * 0.7)));
    resize();
    window.addEventListener('resize', resize);
    return () => {
      iframe.removeEventListener('load', start);
      window.removeEventListener('resize', resize);
      channel.port1.close();
    };
  }, [manifest.id, entry, i18n.resolvedLanguage, theme]);

  return (
    <div className="space-y-3">
      {toast ? <Notice tone={toast.tone}>{toast.message}</Notice> : null}
      <iframe ref={frame} title={title} sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={documentFor(code, theme)} className="w-full rounded-xl border bg-background" style={{ height }} />
    </div>
  );
}
