import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { DispatchPanel } from "@/components/supplier/dispatch-panel";
import { PageTitle, buttonClass } from "@/components/ui";
import { requirePortalUser } from "@/lib/auth";
import { runsPortal, seesPrices } from "@/lib/types";
import { latestDispatch } from "@/lib/supplier";
import { loadDispatch, loadDispatches, loadProductPhotos, loadProducts } from "@/server/supplier-data";
import { dispatchName } from "@/lib/series";
import { loadDispatchBill } from "@/server/invoice-data";

export const metadata: Metadata = { title: "Dispatch" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function SupplierDispatchPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePortalUser();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const owner = runsPortal(user.role);
  // The owner can add products to a dispatch still being loaded, so the products come along for them.
  const [detail, photos, products] = await Promise.all([loadDispatch(id), loadProductPhotos(user.supplierId), owner ? loadProducts(user.supplierId) : Promise.resolve([])]);
  // One VRPRIME deleted for good, or another supplier's (the database returns nothing for it): the list instead.
  if (!detail) redirect("/supplier/dispatches");
  if (detail.dispatch.supplier_id !== user.supplierId) notFound();
  // The warehouse person sees only the newest dispatch made.
  if (!owner && latestDispatch(await loadDispatches(user.supplierId))?.id !== id) redirect("/supplier/dispatches");
  // The bill goes beside the challan for the owner alone.
  const bill = seesPrices(user.role) ? { supplierId: user.supplierId, bill: await loadDispatchBill(user.supplierId, id), invoices: "/supplier/invoices" } : undefined;
  return (
    <>
      <PageTitle
        title={dispatchName(detail.dispatch)}
        action={
          <Link href="/supplier/dispatches" className={buttonClass("row")}>
            All dispatches
          </Link>
        }
      />
      <DispatchPanel detail={detail} who={owner ? "owner" : "scanner"} base="/supplier/dispatches" photos={photos} products={products} bill={bill} />
    </>
  );
}
