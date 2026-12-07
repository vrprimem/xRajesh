import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Scanner } from "@/components/supplier/scanner";
import { requirePortalUser } from "@/lib/auth";
import { dispatchCounts, latestDispatch } from "@/lib/supplier";
import { loadDispatch, loadDispatches } from "@/server/supplier-data";

export const metadata: Metadata = { title: "Scan cartons" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ScanPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePortalUser();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const detail = await loadDispatch(id);
  // One VRPRIME deleted for good, or another supplier's: the list instead.
  if (!detail) redirect("/supplier/dispatches");
  if (detail.dispatch.supplier_id !== user.supplierId) notFound();
  // The warehouse person scans only the newest dispatch made: an older one sends him to that one.
  if (user.role === "supplier_scanner" && latestDispatch(await loadDispatches(user.supplierId))?.id !== id) redirect("/supplier/scan");
  const back = `/supplier/dispatches/${id}`;
  if (detail.dispatch.status !== "planned" && detail.dispatch.status !== "loading") redirect(back);
  const counts = dispatchCounts(detail.lines, detail.cartons);
  return (
    <Scanner
      dispatchId={id}
      number={detail.dispatch.number}
      backHref={back}
      challanHref={`/supplier/dispatches/${id}/challan`}
      planned={counts.planned}
      cartons={detail.cartons.map((c) => ({ barcode: c.barcode, carton_no: c.carton_no, product: c.product, status: c.status }))}
    />
  );
}
