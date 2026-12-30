import type { Metadata } from "next";
import Link from "next/link";
import { DispatchList, MonthCartons } from "@/components/supplier/dispatch-list";
import { PageTitle, buttonClass } from "@/components/ui";
import { requirePortalUser } from "@/lib/auth";
import { runsPortal } from "@/lib/types";
import { latestDispatch } from "@/lib/supplier";
import { loadDispatches, loadProductPhotos } from "@/server/supplier-data";

export const metadata: Metadata = { title: "Dispatches" };

export default async function SupplierDispatchesPage() {
  const user = await requirePortalUser();
  const owner = runsPortal(user.role);
  const [all, photos] = await Promise.all([loadDispatches(user.supplierId), loadProductPhotos(user.supplierId)]);
  // The warehouse person sees only the newest dispatch made; the owner sees them all.
  const latest = owner ? null : latestDispatch(all);
  const dispatches = owner ? all : latest ? [latest] : [];
  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        title="Dispatches"
        sub="Cartons scanned against planned"
        action={
          owner ? (
            <Link href="/supplier/dispatches/new" className={buttonClass("primary")}>
              New dispatch
            </Link>
          ) : undefined
        }
      />
      {owner ? <MonthCartons dispatches={dispatches} /> : null}
      <DispatchList dispatches={dispatches} base="/supplier/dispatches" who={owner ? "owner" : "scanner"} photos={photos} emptyBody={owner ? "Create a dispatch plan: its labels are made at once, one per carton." : "The owner has not planned a dispatch yet."} />
    </div>
  );
}
