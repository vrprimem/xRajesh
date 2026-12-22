import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { InvoicePanel } from "@/components/supplier/invoice-panel";
import { EmptyState, PageTitle, buttonClass } from "@/components/ui";
import { canManage, requireUser } from "@/lib/auth";
import { billDispatches, loadBilling } from "@/server/invoice-data";
import { loadDispatches, loadProducts, loadSupplier } from "@/server/supplier-data";
import { loadPrices } from "@/server/supplies-data";

export const metadata: Metadata = { title: "Supplier tax invoices" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** VRPRIME's owner and admin: the supplier's bills, to see, make and cancel, as the supplier's owner does. */
export default async function SupplierInvoicesView({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!canManage(user)) notFound();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const supplier = await loadSupplier(id);
  if (!supplier) notFound();
  const [billing, dispatches, products, prices] = await Promise.all([loadBilling(id), loadDispatches(id, 200), loadProducts(id), loadPrices(id)]);
  return (
    <>
      <PageTitle
        title={`${supplier.name}: tax invoices`}
        sub="GST bills to VRPRIME, one for each dispatch"
        action={
          <Link href={`/suppliers/${id}`} className={buttonClass("row")}>
            Back to {supplier.name}
          </Link>
        }
      />
      {billing.installed ? (
        <InvoicePanel
          supplierId={id}
          base={`/suppliers/${id}/invoices`}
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
