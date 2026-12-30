import { getPortalUser } from "@/lib/auth";
import { runsPortal } from "@/lib/types";
import { PIECES_PER_PAGE, formatOf, istDay, serialList } from "@/lib/barcode";
import { boxLabelsPdf, pieceLabelsPdf } from "@/lib/barcode-pdf";
import { formatDate } from "@/lib/format";
import { loadBarcodeItems, loadBoxesBySerial } from "@/server/barcode-data";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (body: string, status: number) => new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

/**
 * The supplier's own barcode labels as a PDF to print (the owner's; not the warehouse person's):
 *   ?serials=a,b,c&format=4x6|a4   box labels: one 4 x 6 inch label a page, or 16 on an A4 sticker sheet
 *   ?piece=<supply>&count=N&format=4x6|a4   piece barcodes: 8 a 4 x 6 page, or 48 an A4 sheet, with cut lines
 */
export async function GET(request: Request) {
  const user = await getPortalUser();
  if (!user || !runsPortal(user.role)) return text("Not found", 404);
  const sp = new URL(request.url).searchParams;
  const format = formatOf(sp.get("format"));
  const { items } = await loadBarcodeItems(user.supplierId);
  const byId = new Map(items.map((i) => [i.id, i]));
  const safe = user.supplierName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "supplier";

  let bytes: Uint8Array;
  let name: string;
  const piece = sp.get("piece");
  if (piece) {
    const item = UUID.test(piece) ? byId.get(piece) : undefined;
    if (!item) return text("Ye supply nahi mili.", 404);
    const asked = Number(sp.get("count"));
    // Exactly as many as asked (an odd number leaves the rest of the last page blank); none asked: one full page.
    const count = Number.isInteger(asked) && asked > 0 ? Math.min(2000, asked) : PIECES_PER_PAGE[format];
    bytes = await pieceLabelsPdf({ code: item.pieceCode, name: item.simple ?? item.name }, count, format);
    name = `${safe}-piece-${item.itemNo}-${format}.pdf`;
  } else {
    const boxes = (await loadBoxesBySerial(user.supplierId, serialList(sp.get("serials")))).filter((b) => b.state !== "void");
    if (!boxes.length) return text("Print karne ke liye koi label nahi hai.", 404);
    bytes = await boxLabelsPdf(
      boxes.map((b) => {
        const item = byId.get(b.itemId);
        return { serial: b.serial, name: item?.name ?? "Supply", simple: item?.simple ?? null, qty: b.qty, unit: item?.unit ?? "pcs", printedOn: formatDate(istDay(b.printedAt)) };
      }),
      user.supplierName,
      format,
    );
    name = `${safe}-box-labels-${format}.pdf`;
  }
  return new Response(bytes as unknown as BodyInit, {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}"`, "Cache-Control": "private, no-store" },
  });
}
