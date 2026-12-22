import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { QcLangSwitch } from "@/components/supplier/qc-lang";
import { QcList } from "@/components/supplier/qc-list";
import { EmptyState, PageTitle, buttonClass } from "@/components/ui";
import { canManage, requireUser } from "@/lib/auth";
import { QC_LANG_COOKIE, QC_TEXT, readQcLang } from "@/lib/qc-text";
import { loadQc } from "@/server/qc-data";
import { loadSupplier } from "@/server/supplier-data";

export const metadata: Metadata = { title: "QC" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** VRPRIME's owner and admins only: checking the supplier's cartons by weight when they arrive. */
export default async function SupplierQcPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!canManage(user)) notFound();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const [supplier, qc] = await Promise.all([loadSupplier(id), loadQc(id)]);
  if (!supplier) notFound();
  const lang = readQcLang((await cookies()).get(QC_LANG_COOKIE)?.value);
  const t = QC_TEXT[lang];
  return (
    <div lang={lang}>
      <PageTitle
        title={`${supplier.name}: QC`}
        sub={t.listSub}
        action={
          <div className="flex flex-wrap gap-2">
            <QcLangSwitch lang={lang} />
            <Link href={`/suppliers/${id}`} className={buttonClass("row")}>
              {t.back(supplier.name)}
            </Link>
          </div>
        }
      />
      {qc.installed ? <QcList lang={lang} dispatches={qc.dispatches} products={qc.products} base={`/suppliers/${id}/qc`} /> : <EmptyState title={t.notSetUp} body={t.notSetUpBody} />}
    </div>
  );
}
