import { notFound } from "next/navigation";
import { PIECES_PER_PAGE, formatOf, istDay } from "@/lib/barcode";
import { boxLabelsPdf, pieceLabelsPdf } from "@/lib/barcode-pdf";
import { formatDate } from "@/lib/format";
import { BARCODE_BOXES, BARCODE_ITEMS } from "../barcode-sample";

/** The barcode label PDFs on sample data, for the preview (as /supplier/barcode/print). Development only. */
export async function GET(request: Request) {
  if (process.env.NODE_ENV !== "development") notFound();
  const sp = new URL(request.url).searchParams;
  const format = formatOf(sp.get("format"));
  const piece = BARCODE_ITEMS.find((i) => i.id === sp.get("piece"));
  let bytes: Uint8Array;
  if (piece) {
    const asked = Number(sp.get("count"));
    const count = Number.isInteger(asked) && asked > 0 ? Math.min(400, asked) : PIECES_PER_PAGE[format];
    bytes = await pieceLabelsPdf({ code: piece.pieceCode, name: piece.simple ?? piece.name }, count, format);
  } else {
    const serials = (sp.get("serials") ?? "").split(",").filter(Boolean).slice(0, 500);
    bytes = await boxLabelsPdf(
      serials.map((serial) => {
        const b = BARCODE_BOXES.find((x) => x.serial === serial);
        const item = BARCODE_ITEMS.find((i) => i.id === b?.itemId) ?? BARCODE_ITEMS.find((i) => serial.slice(3, 8) === String(i.itemNo).padStart(5, "0")) ?? BARCODE_ITEMS[0];
        return { serial, name: item.name, simple: item.simple, qty: b?.qty ?? item.perBox ?? 1, unit: item.unit, printedOn: formatDate(istDay(b?.printedAt ?? new Date().toISOString())) };
      }),
      "Rajesh Industries",
      format,
    );
  }
  return new Response(bytes as unknown as BodyInit, { headers: { "Content-Type": "application/pdf", "Content-Disposition": "inline", "Cache-Control": "no-store" } });
}
