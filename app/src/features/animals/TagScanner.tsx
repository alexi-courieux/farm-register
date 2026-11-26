// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Live tag scan: the camera shows a frame, and what is inside it is read over and over (on the
 * device, ADR 0008). Each frame adds readings; misreads change from frame to frame while the real
 * number comes back, so the scan ends when one national ID was read in several frames and clearly
 * leads, or after a time limit with the best guess. The farmer only holds the phone steady.
 */
import type { IdentifierFormat } from '@farm-register/module-sdk';
import { Flashlight, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { INK_LEVELS, readTagImage } from './read-tag';
import { isNationalId, rankCandidates } from './tag-text';

const TIME_LIMIT_MS = 20_000;
/** Frames that must have read the same national ID before the scan stops. */
const FRAMES_TO_AGREE = 3;
/** Sizes read per frame: fewer than for a photo, since more frames come. */
const FRAME_SIDES = [1000, 600, 400];

/**
 * The part of the camera image under the on-screen frame. The video fills its box like CSS
 * `object-fit: cover` (scaled up, centred, edges cut), so screen points map back to video pixels.
 */
function videoArea(v: HTMLVideoElement, frame: HTMLElement): { x: number; y: number; w: number; h: number } {
  const box = v.getBoundingClientRect();
  const guide = frame.getBoundingClientRect();
  const scale = Math.max(box.width / v.videoWidth, box.height / v.videoHeight);
  const left = box.left + (box.width - v.videoWidth * scale) / 2;
  const top = box.top + (box.height - v.videoHeight * scale) / 2;
  return { x: (guide.left - left) / scale, y: (guide.top - top) / scale, w: guide.width / scale, h: guide.height / scale };
}

export function TagScanner({ formats, onDone, onPhoto, onCancel }: { formats: readonly IdentifierFormat[]; onDone: (numbers: string[]) => void; onPhoto: () => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const video = useRef<HTMLVideoElement>(null);
  const guide = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [track, setTrack] = useState<MediaStreamTrack>();
  const [torch, setTorch] = useState(false);
  const [best, setBest] = useState<string>();
  const [cameraFailed, setCameraFailed] = useState(false);
  // Latest callbacks, without restarting the camera when the parent re-renders.
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  }, [onDone]);
  const dialog = useRef<HTMLDialogElement>(null);
  // A modal dialog: focus stays inside, Escape cancels.
  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);

  useEffect(() => {
    cancel.current?.focus();
    // An object, so the loops below see the cleanup's change.
    const run = { stopped: false };
    let stream: MediaStream | undefined;
    const frames: string[][][] = [];
    const started = Date.now();

    const finish = (numbers: string[]) => {
      if (run.stopped) return;
      run.stopped = true;
      done.current(numbers);
    };

    const scan = async () => {
      const v = video.current;
      const g = guide.current;
      if (!v || !g) return;
      const crop = document.createElement('canvas');
      while (!run.stopped) {
        if (v.readyState >= 2 && v.videoWidth) {
          const area = videoArea(v, g);
          crop.width = Math.round(area.w);
          crop.height = Math.round(area.h);
          crop.getContext('2d')?.drawImage(v, area.x, area.y, area.w, area.h, 0, 0, crop.width, crop.height);
          // One ink level per frame, in turn: faint print and dark print both get read.
          const ink = INK_LEVELS[frames.length % INK_LEVELS.length] ?? INK_LEVELS[0];
          const { readings } = await readTagImage(crop, formats, { sides: FRAME_SIDES, inks: [ink] });
          if (run.stopped) return;
          frames.push(readings);
          const ranked = rankCandidates(frames.flat());
          setBest(ranked[0]);
          // Frames (not readings) that saw each national ID: one blurry frame can't win alone.
          const seen = new Map<string, number>();
          for (const frame of frames) for (const n of new Set(frame.flat().filter(isNationalId))) seen.set(n, (seen.get(n) ?? 0) + 1);
          const [first = 0, second = 0] = [...seen.values()].toSorted((a, b) => b - a);
          if (first >= FRAMES_TO_AGREE && second * 2 <= first) return finish(ranked);
        } else {
          await new Promise((r) => setTimeout(r, 100));
        }
        if (Date.now() - started > TIME_LIMIT_MS) return finish(rankCandidates(frames.flat()));
      }
    };

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then(async (s) => {
        stream = s;
        if (run.stopped) return;
        const v = video.current;
        if (!v) return;
        v.srcObject = s;
        await v.play();
        const [videoTrack] = s.getVideoTracks();
        const capabilities = videoTrack?.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined;
        if (capabilities?.torch) setTrack(videoTrack);
        void scan();
      })
      .catch(() => setCameraFailed(true));

    return () => {
      run.stopped = true;
      for (const s of stream?.getTracks() ?? []) s.stop();
    };
  }, [formats]);

  const toggleTorch = async () => {
    if (!track) return;
    try {
      await track.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] });
      setTorch(!torch);
    } catch {
      setTrack(undefined);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-label={t('readTag.scanTitle')}
      className="fixed inset-0 m-0 flex size-full max-h-none max-w-none flex-col bg-black text-white"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
    >
      <div className="flex items-center justify-between gap-2 p-3">
        <p className="text-base font-medium">{t('readTag.scanTitle')}</p>
        <Button ref={cancel} type="button" variant="secondary" className="h-12 gap-2" onClick={onCancel}>
          <X className="size-5" aria-hidden />
          {t('common.cancel')}
        </Button>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <video ref={video} playsInline muted className="absolute inset-0 size-full object-cover" />
        {/* Only what is inside this square is read. */}
        <div className="absolute inset-0 flex items-center justify-center">
          <div ref={guide} aria-hidden className="aspect-square w-[75%] max-w-[75vh] rounded-xl border-4 border-yellow-400 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
        </div>
      </div>
      <div className="space-y-3 p-4">
        <output className="block min-h-6 text-center text-base">{cameraFailed ? t('readTag.noCamera') : best ? t('readTag.seen', { number: best }) : t('readTag.hint')}</output>
        <div className="flex gap-2">
          {track ? (
            <Button type="button" variant="secondary" className="h-12 flex-1 gap-2 text-base" aria-pressed={torch} onClick={() => void toggleTorch()}>
              <Flashlight className="size-5" aria-hidden />
              {t('readTag.lamp')}
            </Button>
          ) : null}
          <Button type="button" variant="secondary" className="h-12 flex-1 text-base" onClick={onPhoto}>
            {t('readTag.photoInstead')}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
