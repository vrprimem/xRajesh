import "server-only";
import { redirect } from "next/navigation";
import { STAFF_HOME } from "@/lib/supplier-nav";
import { runsPortal, seesPrices, type SupplierRole } from "@/lib/types";

/**
 * The warehouse person has his supplies (the godown), dispatches and scanning, and nothing else: on any other supplier
 * page, he is sent back to his supplies.
 */
export function ownerPage(user: { role: SupplierRole }): void {
  if (!runsPortal(user.role)) redirect(STAFF_HOME);
}

/** Pricing and invoices: the supplier's owner alone. His manager goes back to Home, the warehouse person to his supplies. */
export function pricePage(user: { role: SupplierRole }): void {
  ownerPage(user);
  if (!seesPrices(user.role)) redirect("/supplier");
}
