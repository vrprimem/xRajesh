import type { Metadata } from "next";
import { BarcodeLabels } from "@/components/supplier/barcode-labels";
import { EmptyState } from "@/components/ui";
import { requirePortalUser } from "@/lib/auth";
import { loadBarcodeItems, loadBoxes } from "@/server/barcode-data";
import { ownerPage } from "@/server/staff-pages";

export const metadata: Metadata = { title: "Barcode labels" };

/** Rajesh's barcode labels: make, print and cancel box labels; print piece barcodes. Not the warehouse person's. */
export default async function SupplierBarcodeLabelsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePortalUser();
  ownerPage(user);
  const sp = await searchParams;
  const { items, installed } = await loadBarcodeItems(user.supplierId);
  if (!installed) return <EmptyState title="Barcode abhi chalu nahi hua" body="VRPRIME isse jald chalu karega." />;
  const chosen = items.find((i) => i.id === sp.item) ?? items[0] ?? null;
  const boxes = chosen ? await loadBoxes(user.supplierId, chosen.id) : [];
  return <BarcodeLabels items={items} chosen={chosen} boxes={boxes} printHref="/supplier/barcode/print" base="/supplier/barcode/labels" scanHref="/supplier/barcode" />;
}
