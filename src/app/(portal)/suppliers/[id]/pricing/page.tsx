import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PricingPanel } from "@/components/supplier/pricing-panel";
import { EmptyState, PageTitle, buttonClass } from "@/components/ui";
import { canManage, requireUser } from "@/lib/auth";
import { loadProducts, loadSupplier } from "@/server/supplier-data";
import { loadPrices, loadRecipes } from "@/server/supplies-data";

export const metadata: Metadata = { title: "Supplier pricing" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** VRPRIME's owner and admin: the supplier's price list, to see and change, as the supplier's owner does. */
export default async function SupplierPricingView({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!canManage(user)) notFound();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const supplier = await loadSupplier(id);
  if (!supplier) notFound();
  const [prices, recipes, products] = await Promise.all([loadPrices(id), loadRecipes(id), loadProducts(id)]);
  return (
    <>
      <PageTitle
        title={`${supplier.name}: pricing`}
        sub="Selling and buying prices, and what is left on each piece"
        action={
          <Link href={`/suppliers/${id}`} className={buttonClass("row")}>
            Back to {supplier.name}
          </Link>
        }
      />
      {prices.installed ? (
        <PricingPanel supplierId={id} rows={prices.rows} recipes={recipes} cartons={Object.fromEntries(products.map((p) => [p.id, p.units_per_carton]))} />
      ) : (
        <EmptyState title="Pricing is not set up yet" body="The database needs its update first." />
      )}
    </>
  );
}
