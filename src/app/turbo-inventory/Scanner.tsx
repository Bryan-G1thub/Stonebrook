"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { IScannerControls } from "@zxing/browser";

type ScannerProps = {
  onScan: (barcode: string) => void;
  onClose: () => void;
  title?: string;
  continuous?: boolean;
  /** USB / Bluetooth gun (keyboard wedge) is primary; camera is optional. */
  hardwareFirst?: boolean;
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
  hardwareFirst = false,
  header,
  panel,
  paused = false,
  overlay,
}: ScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const onScanRef = useRef(onScan);
  const continuousRef = useRef(continuous);
  const pausedRef = useRef(paused);
  const lockedRef = useRef(false);
  const wasPausedRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const [cameraOn, setCameraOn] = useState(!hardwareFirst);

  onScanRef.current = onScan;
  continuousRef.current = continuous;

  const focusInput = () => {
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  useEffect(() => {
    pausedRef.current = paused;
    if (wasPausedRef.current && !paused) {
      const timer = window.setTimeout(() => {
        lockedRef.current = false;
        focusInput();
      }, hardwareFirst ? 200 : 1200);
      wasPausedRef.current = false;
      return () => window.clearTimeout(timer);
    }
    wasPausedRef.current = paused;
    if (!paused) focusInput();
  }, [paused, hardwareFirst]);

  useEffect(() => {
    focusInput();
  }, []);

  const deliverRef = useRef<(text: string, ctrls?: IScannerControls) => void>(
    () => {},
  );
  deliverRef.current = (text: string, ctrls?: IScannerControls) => {
    const value = text.trim();
    if (!value || lockedRef.current || pausedRef.current) return;
    if (!continuousRef.current) {
      ctrls?.stop();
    } else {
      lockedRef.current = true;
      window.setTimeout(() => {
        lockedRef.current = false;
        focusInput();
      }, hardwareFirst ? 400 : 1200);
    }
    onScanRef.current(value);
    focusInput();
  };

  // Hardware guns type digits very fast then Enter — catch when focus isn't on the field.
  useEffect(() => {
    if (!hardwareFirst) return;
    let buffer = "";
    let lastKeyAt = 0;

    const onKeyDown = (event: KeyboardEvent) => {
      if (pausedRef.current || lockedRef.current) return;
      const target = event.target as HTMLElement | null;
      // Focused scan field uses the form submit path — don't double-fire.
      if (target === inputRef.current) return;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || target?.isContentEditable) {
        return;
      }

      if (event.key === "Enter") {
        const code = buffer.trim();
        buffer = "";
        if (!code) return;
        event.preventDefault();
        deliverRef.current(code);
        setManual("");
        return;
      }

      if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      const now = Date.now();
      // Guns blast keys < ~50ms apart; slow typing resets the buffer.
      if (now - lastKeyAt > 80) buffer = "";
      lastKeyAt = now;
      buffer += event.key;
      setManual(buffer);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hardwareFirst]);

  useEffect(() => {
    if (!cameraOn) return;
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
          "The camera needs a secure connection. Use the gun or type the barcode.",
        );
        return;
      }

      const { BrowserMultiFormatReader } = await import("@zxing/browser");
      if (cancelled) return;

      const reader = new BrowserMultiFormatReader(undefined, {
        delayBetweenScanAttempts: 200,
      });

      const active = await reader.decodeFromConstraints(
        { video: { facingMode: { ideal: "environment" } }, audio: false },
        video,
        (result, _error, ctrls) => {
          if (!result) return;
          const text = result.getText().trim();
          if (!text) return;
          deliverRef.current(text, ctrls);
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
  }, [cameraOn]);

  const submitManual = (event: React.FormEvent) => {
    event.preventDefault();
    const barcode = manual.trim();
    if (!barcode || lockedRef.current || pausedRef.current) return;
    setManual("");
    deliverRef.current(barcode);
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

      {hardwareFirst && (
        <div className="px-4 pb-3">
          <p className="rounded-xl bg-white/10 px-4 py-3 text-sm text-white/85">
            Point your UPC gun here — it should beep and sell one unit. Camera is
            optional.
          </p>
        </div>
      )}

      {cameraOn ? (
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
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 bg-zinc-950 px-6">
          <p className="text-center text-lg font-medium text-white">
            Ready for scanner
          </p>
          <p className="max-w-xs text-center text-sm text-white/60">
            Scan a UPC with your gun, or turn the camera on below.
          </p>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setCameraOn(true);
            }}
            className="rounded-xl border border-white/30 px-4 py-3 text-sm font-medium text-white"
          >
            Use camera instead
          </button>
        </div>
      )}
      {panel}

      <form
        onSubmit={submitManual}
        className="bg-white px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-zinc-900"
      >
        <label className="block text-sm text-zinc-500" htmlFor="manual-barcode">
          {hardwareFirst
            ? "Scanner gun / barcode"
            : "Or type the barcode"}
        </label>
        <div className="mt-2 flex gap-2">
          <input
            id="manual-barcode"
            ref={inputRef}
            value={manual}
            onChange={(event) => setManual(event.target.value)}
            onBlur={() => {
              if (hardwareFirst && !paused) focusInput();
            }}
            inputMode="numeric"
            autoComplete="off"
            autoFocus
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
        {hardwareFirst && cameraOn && (
          <button
            type="button"
            onClick={() => setCameraOn(false)}
            className="mt-3 w-full py-2 text-sm text-zinc-500"
          >
            Hide camera
          </button>
        )}
      </form>
      {overlay ? <div className="absolute inset-0 z-20">{overlay}</div> : null}
    </div>
  );
}

function cameraErrorMessage(error: unknown) {
  if (!window.isSecureContext) {
    return "The camera needs a secure connection. Use the gun or type the barcode.";
  }
  if (error instanceof DOMException && error.name === "NotAllowedError") {
    return "Camera permission is blocked. Use the gun, or allow the camera.";
  }
  if (error instanceof DOMException && error.name === "NotFoundError") {
    return "No camera was found. Use the gun or type the barcode.";
  }
  return "The camera didn't start. Use the gun or type the barcode.";
}
