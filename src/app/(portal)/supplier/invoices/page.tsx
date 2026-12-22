import type { Metadata } from "next";
import { InvoicePanel } from "@/components/supplier/invoice-panel";
import { EmptyState, PageTitle } from "@/components/ui";
import { requirePortalUser } from "@/lib/auth";
import { billDispatches, loadBilling } from "@/server/invoice-data";
import { loadDispatches, loadProducts } from "@/server/supplier-data";
import { ownerPage } from "@/server/staff-pages";
import { loadPrices } from "@/server/supplies-data";

export const metadata: Metadata = { title: "Tax invoices" };

/** The supplier's GST bills to VRPRIME, one a dispatch. The owner's alone (and VRPRIME's admin). */
export default async function SupplierInvoicesPage() {
  const user = await requirePortalUser();
  ownerPage(user);
  const [billing, dispatches, products, prices] = await Promise.all([loadBilling(user.supplierId), loadDispatches(user.supplierId, 200), loadProducts(user.supplierId), loadPrices(user.supplierId)]);
  return (
    <>
      <PageTitle title="Tax invoices" sub="GST bills to VRPRIME, one for each dispatch" />
      {billing.installed ? (
        <InvoicePanel
          supplierId={user.supplierId}
          base="/supplier/invoices"
          details={billing.details}
          groups={billing.groups}
          bill={billing.bill}
          invoices={billing.invoices}
          dispatches={billDispatches(dispatches)}
          products={products.map((p) => ({ id: p.id, name: p.name, active: p.active }))}
          prices={prices.rows}
        />
      ) : (
        <EmptyState title="Tax invoices are not set up yet" body="The database needs its update first." />
      )}
    </>
  );
}
