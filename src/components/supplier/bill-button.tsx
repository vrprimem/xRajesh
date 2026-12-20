"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { useToast } from "@/components/toast";
import { buttonClass } from "@/components/ui";
import { seriesCode } from "@/lib/series";
import { makeInvoice } from "@/server/actions/invoices";

export type DispatchBill = {
  supplierId: string;
  /** The bill already made for this dispatch, if any. */
  bill: { id: string; no: string } | null;
  /** Where a bill's PDF is: `${invoices}/${id}/pdf`; the Invoices page itself for a dispatch from before the series. */
  invoices: string;
};

/**
 * The bill beside the challan, so both go out together: its PDF once made; for a dispatch in the series, made (its number
 * is the dispatch's code, nothing to type) and downloaded in one go; before the series, the Invoices page, where the
 * challan number is written. `demo`: the preview, which saves nothing.
 */
export function BillButton({ dispatch, data, demo = false }: { dispatch: { id: string; challan_no?: number | null }; data: DispatchBill; demo?: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  if (data.bill) {
    return (
      <a href={demo ? "/dev/supplier/invoice" : `${data.invoices}/${data.bill.id}/pdf`} download className={buttonClass("primary")}>
        Download bill {data.bill.no} (PDF)
      </a>
    );
  }
  if (dispatch.challan_no == null) {
    return (
      <Link href={data.invoices} className={buttonClass("outline")}>
        Make the bill (Invoices page)
      </Link>
    );
  }
  const code = seriesCode(dispatch.challan_no);
  const make = () =>
    start(async () => {
      if (demo) {
        toast.show(`Bill ${code} made (preview: nothing saved)`, "ok");
        return;
      }
      const r = await makeInvoice(data.supplierId, dispatch.id, code);
      if (!r.ok || !r.data) {
        toast.show(r.message, "bad");
        return;
      }
      toast.show(`Bill ${code} made`, "ok");
      // The browser downloads the PDF; the page then shows "Download bill" instead.
      const a = document.createElement("a");
      a.href = `${data.invoices}/${r.data.id}/pdf`;
      a.download = "";
      a.click();
      router.refresh();
    });
  return (
    <button type="button" onClick={make} disabled={pending} className={buttonClass("primary")}>
      {pending ? "Making the bill…" : `Make bill ${code} and download`}
    </button>
  );
}
