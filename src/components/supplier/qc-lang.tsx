"use client";

import { useRouter } from "next/navigation";
import { buttonClass } from "@/components/ui";
import { QC_LANG_COOKIE, type QcLang } from "@/lib/qc-text";

/** Hindi or English for the QC pages, kept on this device for a year. */
export function QcLangSwitch({ lang }: { lang: QcLang }) {
  const router = useRouter();
  const choose = (to: QcLang) => {
    document.cookie = `${QC_LANG_COOKIE}=${to}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  };
  return (
    <div role="group" aria-label="भाषा / Language" className="flex gap-1.5">
      <button type="button" lang="hi" aria-pressed={lang === "hi"} className={buttonClass(lang === "hi" ? "primary" : "row")} onClick={() => choose("hi")}>
        हिंदी
      </button>
      <button type="button" lang="en" aria-pressed={lang === "en"} className={buttonClass(lang === "en" ? "primary" : "row")} onClick={() => choose("en")}>
        English
      </button>
    </div>
  );
}
