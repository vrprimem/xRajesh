import { canManage, getActiveUser } from "@/lib/auth";
import { invoiceDownload } from "@/server/invoice-download";
import { loadInvoice } from "@/server/invoice-data";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => new Response("Not found", { status: 404 });

/** VRPRIME's copy of a supplier's bill (owner and admin). */
export async function GET(request: Request, { params }: { params: Promise<{ id: string; invoiceId: string }> }) {
  const user = await getActiveUser();
  if (!user || !canManage(user)) return notFound();
  const { id, invoiceId } = await params;
  if (!UUID.test(id) || !UUID.test(invoiceId)) return notFound();
  const inv = await loadInvoice(id, invoiceId);
  if (!inv) return notFound();
  return invoiceDownload(inv, new URL(request.url).searchParams.get("inline") === "1");
}
