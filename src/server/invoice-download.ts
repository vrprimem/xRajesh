import "server-only";
import { invoicePdf } from "@/lib/invoice-pdf";
import type { Invoice } from "@/lib/invoice";

/** A tax invoice as a PDF: downloaded, or opened in the browser with `inline`. */
export async function invoiceDownload(inv: Invoice, inline = false): Promise<Response> {
  const bytes = await invoicePdf(inv);
  const name = `invoice-${inv.invoice_no.replace(/[^A-Za-z0-9-]+/g, "-")}${inv.status === "cancelled" ? "-cancelled" : ""}.pdf`;
  return new Response(bytes as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
