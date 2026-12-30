import type { ReactNode } from "react";
import { PortalShell } from "@/components/portal-shell";
import { HelperBot } from "@/components/supplier/helper-bot";
import { requirePortalUser } from "@/lib/auth";
import { runsPortal } from "@/lib/types";
import { SUPPLIER_MORE, supplierLinks } from "@/lib/supplier-nav";
import { createClient } from "@/lib/supabase/server";

/** The supplier's screens: for supplier logins only. VRPRIME's own people are sent to their Suppliers page. */
export default async function SupplierLayout({ children }: { children: ReactNode }) {
  const user = await requirePortalUser();
  const supabase = await createClient();
  // The database limits this to the person's own notifications.
  const { count } = await supabase.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null);
  const links = supplierLinks(user.role, count ?? 0);
  return (
    <PortalShell home="/supplier" title={user.supplierName} sub={`VRPRIME supplier portal · ${user.name}${runsPortal(user.role) ? "" : " (warehouse)"}`} links={links} more={SUPPLIER_MORE}>
      {children}
      {runsPortal(user.role) ? <HelperBot /> : null}
    </PortalShell>
  );
}
