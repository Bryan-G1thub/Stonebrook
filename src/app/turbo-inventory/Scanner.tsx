"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { IScannerControls } from "@zxing/browser";

type ScannerProps = {
  onScan: (barcode: string) => void;
  onClose: () => void;
  title?: string;
  continuous?: boolean;
  header?: ReactNode;
  panel?: ReactNode;
  paused?: boolean;
  overlay?: ReactNode;
};

export default function Scanner({
  onScan,
  onClose,
  title = "Scan barcode",
  continuous = false,
  header,
  panel,
  paused = false,
  overlay,
}: ScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onScanRef = useRef(onScan);
  const continuousRef = useRef(continuous);
  const pausedRef = useRef(paused);
  const lockedRef = useRef(false);
  const wasPausedRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState("");

  onScanRef.current = onScan;
  continuousRef.current = continuous;

  useEffect(() => {
    pausedRef.current = paused;
    if (wasPausedRef.current && !paused) {
      const timer = window.setTimeout(() => {
        lockedRef.current = false;
      }, 1200);
      wasPausedRef.current = false;
      return () => window.clearTimeout(timer);
    }
    wasPausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let cancelled = false;
    let controls: IScannerControls | null = null;

    const stopVideo = () => {
      controls?.stop();
      const stream = video.srcObject;
      if (stream instanceof MediaStream) {
        stream.getTracks().forEach((track) => track.stop());
      }
      video.srcObject = null;
    };

    const start = async () => {
      if (!window.isSecureContext) {
        setError(
          "The camera needs a secure connection. Type the barcode instead.",
        );
        return;
      }

      const { BrowserMultiFormatReader } = await import("@zxing/browser");
      if (cancelled) return;

      const reader = new BrowserMultiFormatReader(undefined, {
        delayBetweenScanAttempts: 200,
      });
      const deliver = (text: string, ctrls?: IScannerControls) => {
        if (cancelled || lockedRef.current || pausedRef.current) return;
        if (!continuousRef.current) {
          cancelled = true;
          ctrls?.stop();
        } else {
          lockedRef.current = true;
        }
        onScanRef.current(text);
      };

      const active = await reader.decodeFromConstraints(
        { video: { facingMode: { ideal: "environment" } }, audio: false },
        video,
        (result, _error, ctrls) => {
          if (!result) return;
          const text = result.getText().trim();
          if (!text) return;
          deliver(text, ctrls);
        },
      );
      controls = active;
      if (cancelled) active.stop();
    };

    start().catch((caught: unknown) => {
      if (!cancelled) setError(cameraErrorMessage(caught));
    });

    return () => {
      cancelled = true;
      stopVideo();
    };
  }, []);

  const submitManual = (event: React.FormEvent) => {
    event.preventDefault();
    const barcode = manual.trim();
    if (!barcode || lockedRef.current || pausedRef.current) return;
    setManual("");
    if (continuousRef.current) lockedRef.current = true;
    onScan(barcode);
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black pt-[env(safe-area-inset-top)] text-white">
      <div className="flex items-center justify-between gap-3 px-4 py-2">
        <h1 className="min-w-0 truncate text-base font-medium">{title}</h1>
        <button
          type="button"
          onClick={onClose}
          className="shrink-0 rounded-lg px-3 py-3 text-base text-white/80"
        >
          Close
        </button>
      </div>
      {header}

      <div className="relative min-h-48 flex-1 bg-zinc-900">
        <video
          ref={videoRef}
          className="h-full w-full object-cover"
          autoPlay
          muted
          playsInline
        />
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="h-28 w-[min(16rem,78vw)] rounded-2xl border-2 border-white/80 shadow-[0_0_0_999px_rgba(0,0,0,0.35)] sm:h-36 sm:w-72" />
        </div>
        {error && (
          <p className="absolute inset-x-4 bottom-4 rounded-xl bg-black/80 px-4 py-3 text-sm text-white">
            {error}
          </p>
        )}
      </div>
      {panel}

      <form
        onSubmit={submitManual}
        className="bg-white px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-zinc-900"
      >
        <label className="block text-sm text-zinc-500" htmlFor="manual-barcode">
          Or type the barcode
        </label>
        <div className="mt-2 flex gap-2">
          <input
            id="manual-barcode"
            value={manual}
            onChange={(event) => setManual(event.target.value)}
            inputMode="numeric"
            autoComplete="off"
            enterKeyHint="done"
            className="min-w-0 flex-1 rounded-xl border border-zinc-300 px-3 py-3 text-base outline-none focus:border-zinc-900"
          />
          <button
            type="submit"
            disabled={!manual.trim()}
            className="rounded-xl bg-zinc-900 px-4 py-3 text-base font-medium text-white disabled:bg-zinc-300"
          >
            Use
          </button>
        </div>
      </form>
      {overlay ? <div className="absolute inset-0 z-20">{overlay}</div> : null}
    </div>
  );
}

function cameraErrorMessage(error: unknown) {
  if (!window.isSecureContext) {
    return "The camera needs a secure connection. Type the barcode instead.";
  }
  if (error instanceof DOMException && error.name === "NotAllowedError") {
    return "Camera permission is blocked. Allow it, or type the barcode.";
  }
  if (error instanceof DOMException && error.name === "NotFoundError") {
    return "No camera was found. Type the barcode instead.";
  }
  return "The camera didn't start. Type the barcode instead.";
}
