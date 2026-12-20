import "server-only";
import { readDispatched, readPayments, type Dispatched, type Payment } from "@/lib/accounts";
import type { Invoice } from "@/lib/invoice";
import { loadBilling } from "@/server/invoice-data";
import { notInstalled, soft, supplierDb } from "@/server/supplier-data";

// What the accounts page reads: the supplier's bills, VRPRIME's payments to them and what each dispatch carried. Only
// VRPRIME's owner and admins get the payments and the dispatch sums; the database gives anyone else nothing.

export type Accounts = { invoices: Invoice[]; payments: Payment[]; dispatched: Dispatched[]; installed: boolean };

export async function loadAccounts(supplierId: string): Promise<Accounts> {
  const db = await supplierDb();
  const [billing, payments, dispatched] = await Promise.all([
    loadBilling(supplierId),
    db.from("vrprime_supplier_payments").select("id, paid_on, amount, mode, reference, note, source, created_at").eq("supplier_id", supplierId).order("paid_on", { ascending: false }).order("created_at", { ascending: false }).limit(2000),
    db.rpc("vrprime_accounts_dispatched", { p_supplier: supplierId }),
  ]);
  if (notInstalled(payments.error) || notInstalled(dispatched.error)) return { invoices: billing.invoices, payments: [], dispatched: [], installed: false };
  return {
    invoices: billing.invoices,
    payments: readPayments(soft("payments", payments.error, payments.data, [])),
    dispatched: readDispatched(soft("dispatched", dispatched.error, dispatched.data as unknown[] | null, [])),
    installed: true,
  };
}
