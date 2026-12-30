import type { Metadata } from "next";
import { BarcodeScan } from "@/components/supplier/barcode-scan";
import { EmptyState } from "@/components/ui";
import { requirePortalUser } from "@/lib/auth";
import { runsPortal } from "@/lib/types";
import { loadBarcodeItems, loadScanLog } from "@/server/barcode-data";

export const metadata: Metadata = { title: "Barcode scan" };

/** The godown's barcode scanning: maal aaya, khatam, bahar. Rajesh and Mahesh both. */
export default async function SupplierBarcodePage() {
  const user = await requirePortalUser();
  const [{ items, installed }, log] = await Promise.all([loadBarcodeItems(user.supplierId), loadScanLog(user.supplierId, 1)]);
  if (!installed) return <EmptyState title="Barcode abhi chalu nahi hua" body="VRPRIME isse jald chalu karega." />;
  const owner = runsPortal(user.role);
  return (
    <BarcodeScan
      supplierId={user.supplierId}
      items={items.map((i) => ({ id: i.id, name: i.simple ?? i.name, unit: i.unit }))}
      log={log}
      undoAll={owner}
      labelsHref={owner ? "/supplier/barcode/labels" : undefined}
    />
  );
}
