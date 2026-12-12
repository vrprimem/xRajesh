import { getPortalUser } from "@/lib/auth";
import { invoiceDownload } from "@/server/invoice-download";
import { loadInvoice } from "@/server/invoice-data";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => new Response("Not found", { status: 404 });

/** One of the supplier's bills as a PDF: the supplier's owner only (the database gives the warehouse person nothing). */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getPortalUser();
  if (!user || user.role !== "supplier_owner") return notFound();
  const { id } = await params;
  if (!UUID.test(id)) return notFound();
  const inv = await loadInvoice(user.supplierId, id);
  if (!inv) return notFound();
  return invoiceDownload(inv, new URL(request.url).searchParams.get("inline") === "1");
}
