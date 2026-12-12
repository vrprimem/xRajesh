import { invoiceDownload } from "@/server/invoice-download";
import { SAMPLE_INVOICE } from "../invoice-sample";

/** Development only: the sample tax invoice as a PDF. `?inline=1` shows it in the browser; `?cancelled=1` cancelled. */
export async function GET(request: Request) {
  if (process.env.NODE_ENV !== "development") return new Response("Not found", { status: 404 });
  const url = new URL(request.url);
  const inv = url.searchParams.get("cancelled") === "1" ? { ...SAMPLE_INVOICE, status: "cancelled" as const, cancel_reason: "Wrong rate" } : SAMPLE_INVOICE;
  return invoiceDownload(inv, url.searchParams.get("inline") === "1");
}
