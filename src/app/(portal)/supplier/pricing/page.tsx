import type { Metadata } from "next";
import { PricingPanel } from "@/components/supplier/pricing-panel";
import { EmptyState, PageTitle } from "@/components/ui";
import { requirePortalUser } from "@/lib/auth";
import { loadProducts } from "@/server/supplier-data";
import { ownerPage } from "@/server/staff-pages";
import { loadPrices, loadRecipes } from "@/server/supplies-data";

export const metadata: Metadata = { title: "Pricing" };

/** The supplier's price list: products he sells and the supplies he buys. The owner's alone (and VRPRIME's admin). */
export default async function SupplierPricingPage() {
  const user = await requirePortalUser();
  ownerPage(user);
  const [prices, recipes, products] = await Promise.all([loadPrices(user.supplierId), loadRecipes(user.supplierId), loadProducts(user.supplierId)]);
  return (
    <>
      <PageTitle title="Pricing" sub="Selling and buying prices, and what is left on each piece" />
      {prices.installed ? (
        <PricingPanel supplierId={user.supplierId} rows={prices.rows} recipes={recipes} cartons={Object.fromEntries(products.map((p) => [p.id, p.units_per_carton]))} />
      ) : (
        <EmptyState title="Pricing is not set up yet" body="The database needs its update first." />
      )}
    </>
  );
}
