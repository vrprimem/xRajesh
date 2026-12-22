import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { QcDispatch } from "@/components/supplier/qc-dispatch";
import { QcLangSwitch } from "@/components/supplier/qc-lang";
import { PageTitle, buttonClass } from "@/components/ui";
import { canManage, requireUser } from "@/lib/auth";
import { QC_LANG_COOKIE, QC_TEXT, readQcLang } from "@/lib/qc-text";
import { loadQc } from "@/server/qc-data";
import { loadSupplier } from "@/server/supplier-data";

export const metadata: Metadata = { title: "QC" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Checking one dispatch, carton by carton. */
export default async function SupplierQcDispatchPage({ params }: { params: Promise<{ id: string; dispatchId: string }> }) {
  const user = await requireUser();
  if (!canManage(user)) notFound();
  const { id, dispatchId } = await params;
  if (!UUID.test(id) || !UUID.test(dispatchId)) notFound();
  const [supplier, qc] = await Promise.all([loadSupplier(id), loadQc(id, dispatchId)]);
  const dispatch = qc.dispatches[0];
  if (!supplier || !dispatch) notFound();
  const lang = readQcLang((await cookies()).get(QC_LANG_COOKIE)?.value);
  return (
    <div lang={lang}>
      <PageTitle
        title={`QC: ${dispatch.name}`}
        sub={supplier.name}
        action={
          <div className="flex flex-wrap gap-2">
            <QcLangSwitch lang={lang} />
            <Link href={`/suppliers/${id}/qc`} className={buttonClass("row")}>
              {QC_TEXT[lang].all}
            </Link>
          </div>
        }
      />
      <QcDispatch lang={lang} supplierId={id} dispatch={dispatch} products={qc.products} />
    </div>
  );
}
