import { PHOTO_ID } from "@/lib/photos";
import { logError } from "@/lib/redact";
import { createClient } from "@/lib/supabase/server";

const notFound = () => new Response("Not found", { status: 404 });

/**
 * A product photo, for whoever may see it: the file is read as the signed-in person, so the storage rules decide
 * (VRPRIME's owner and admin, and a supplier with a product linked to that master SKU). Every upload is a new file, so
 * the browser may keep it for good.
 */
export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  if (!PHOTO_ID.test(file)) return notFound();
  const supabase = await createClient();
  const { data, error } = await supabase.storage.from("product-photos").download(`${file}.jpg`);
  if (error || !data) return notFound();
  // ?small=1: a copy big enough for the little pictures in lists, sharp on a phone's screen too.
  let body: BodyInit = data;
  if (new URL(request.url).searchParams.get("small")) {
    try {
      const { default: sharp } = await import("sharp");
      body = new Uint8Array(await sharp(await data.arrayBuffer()).rotate().resize(200, 200, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer());
    } catch (e) {
      // The full photo still shows.
      logError("small photo", e);
    }
  }
  return new Response(body, {
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
