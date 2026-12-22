"use client";

import { useEffect, useRef, useState } from "react";
import { makeReader } from "@/components/supplier/scanner";
import { buttonClass } from "@/components/ui";
import type { QcText } from "@/lib/qc-text";

/** The phone's camera reading labels: `onCode` gets each code it sees (the same one again only after 2.5 seconds). */
export function CameraBox({ t, onCode }: { t: QcText; onCode: (code: string) => void }) {
  const [state, setState] = useState<"off" | "starting" | "on" | "blocked">("off");
  const [qrOnly, setQrOnly] = useState(false);
  const [starts, setStarts] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  const last = useRef({ code: "", at: 0 });
  const onCodeRef = useRef(onCode);
  useEffect(() => {
    onCodeRef.current = onCode;
  }, [onCode]);

  useEffect(() => {
    if (!starts) return;
    let stop = false;
    let timer = 0;
    let media: MediaStream | null = null;
    (async () => {
      try {
        media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } }, audio: false });
        if (stop) return media.getTracks().forEach((k) => k.stop());
        if (video.current) {
          video.current.srcObject = media;
          await video.current.play();
        }
        const reader = await makeReader();
        if (stop) return;
        setQrOnly(reader.qrOnly);
        setState("on");
        const tick = async () => {
          if (stop) return;
          try {
            const code = video.current ? await reader.read(video.current) : null;
            const now = Date.now();
            if (code && !stop && !(code === last.current.code && now - last.current.at < 2500)) {
              last.current = { code, at: now };
              onCodeRef.current(code);
            }
          } catch {
            // A frame that could not be read: try the next one.
          }
          if (!stop) timer = window.setTimeout(() => void tick(), 200);
        };
        void tick();
      } catch {
        if (!stop) setState("blocked");
      }
    })();
    return () => {
      stop = true;
      window.clearTimeout(timer);
      media?.getTracks().forEach((k) => k.stop());
    };
  }, [starts]);

  const showing = state === "on" || state === "starting";
  return (
    <div>
      <div className={showing ? "overflow-hidden rounded-[14px] border border-line bg-black" : ""}>
        <video ref={video} playsInline muted className={`aspect-[4/3] w-full object-cover ${showing ? "" : "hidden"}`} />
      </div>
      {showing ? null : (
        <>
          {state === "blocked" ? <p className="mb-2 text-[15px] font-semibold text-bad">{t.cameraBlocked}</p> : null}
          <button
            type="button"
            className={buttonClass("secondary")}
            onClick={() => {
              setState("starting");
              setStarts((n) => n + 1);
            }}
          >
            {state === "blocked" ? t.cameraAgain : t.camera}
          </button>
        </>
      )}
      {state === "on" && qrOnly ? <p className="t-caption mt-1">{t.cameraQr}</p> : null}
    </div>
  );
}
