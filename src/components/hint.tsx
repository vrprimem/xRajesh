"use client";

import { useId, useState, type ReactNode } from "react";

// A card's title with its explanation tucked away (the user, 2026-12-08: "so many texts ... make them hidden ... the
// site looks so much congested"): a small "i" next to the title shows the explanation, a second tap hides it again.

export function TitleWithHint({ title, id, hint }: { title: ReactNode; id?: string; hint: ReactNode }) {
  const [open, setOpen] = useState(false);
  const hintId = useId();
  return (
    <>
      <div className="flex items-center gap-2">
        <h2 id={id} className="t-card-title">
          {title}
        </h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={hintId}
          aria-label={open ? "Hide the explanation" : "What is this?"}
          onClick={() => setOpen((o) => !o)}
          className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border text-[13px] font-bold focus-ring ${open ? "border-ink bg-ink text-canvas" : "border-frame text-faint"}`}
        >
          i
        </button>
      </div>
      {open ? (
        <p id={hintId} className="t-caption mt-1">
          {hint}
        </p>
      ) : null}
    </>
  );
}
