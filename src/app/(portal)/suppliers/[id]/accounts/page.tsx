import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AccountsPanel } from "@/components/supplier/accounts-panel";
import { EmptyState, PageTitle, buttonClass } from "@/components/ui";
import { canManage, requireUser } from "@/lib/auth";
import { todayIST } from "@/lib/format";
import { loadAccounts } from "@/server/accounts-data";
import { loadSupplier } from "@/server/supplier-data";

export const metadata: Metadata = { title: "Supplier accounts" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** VRPRIME's owner and admins only: the supplier's bills, what was dispatched and VRPRIME's payments to them. */
export default async function SupplierAccountsView({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!canManage(user)) notFound();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const supplier = await loadSupplier(id);
  if (!supplier) notFound();
  const accounts = await loadAccounts(id);
  return (
    <>
      <PageTitle
        title={`${supplier.name}: accounts`}
        sub="Bills, dispatches and payments · VRPRIME's owner and admins only"
        action={
          <Link href={`/suppliers/${id}`} className={buttonClass("row")}>
            Back to {supplier.name}
          </Link>
        }
      />
      {accounts.installed ? (
        <AccountsPanel supplierId={id} supplierName={supplier.name} invoices={accounts.invoices} payments={accounts.payments} dispatched={accounts.dispatched} today={todayIST()} />
      ) : (
        <EmptyState title="Accounts are not set up yet" body="The database needs its update first." />
      )}
    </>
  );
}
