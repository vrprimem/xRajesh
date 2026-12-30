import type { Metadata } from "next";
import Link from "next/link";
import { MonthCartons } from "@/components/supplier/dispatch-list";
import { PlanList } from "@/components/supplier/plan-list";
import { BookDates } from "@/components/supplier/day-book";
import { ForecastTable, LinePlanCard, LinesEditor, SignalBoard } from "@/components/supplier/forecast-panel";
import { ProduceList } from "@/components/supplier/produce-list";
import { StockTable } from "@/components/supplier/stock-table";
import { StatTile } from "@/components/supplier/entry-kit";
import { Card, PageTitle, SectionHead, buttonClass } from "@/components/ui";
import { requirePortalUser } from "@/lib/auth";
import { runsPortal } from "@/lib/types";
import { addDays, formatNumber, todayIST } from "@/lib/format";
import { dispatchSignals, planSignals, supplySignals } from "@/lib/signals";
import { formatBoxes, isLow, staffItemName, type ItemUnit } from "@/lib/supplies";
import { loadDispatches, loadForecast, loadPlans, loadProduce, loadProductPhotos, loadStock } from "@/server/supplier-data";
import { loadItemStock, loadProduction } from "@/server/supplies-data";
import { ownerPage } from "@/server/staff-pages";

export const metadata: Metadata = { title: "Supplier portal" };

/**
 * The supplier's one screen, most urgent first: today's work on each line (the user, 2026-12-07: "make it at the top
 * whenever rajesh opens the site"), what VRPRIME needs made, the next dispatch and how far its loading is,
 * cartons sent this month, and stock at VRPRIME. The warehouse person sees the dispatch part only.
 */
export default async function SupplierHome() {
  const user = await requirePortalUser();
  ownerPage(user);
  const owner = runsPortal(user.role);
  const today = todayIST();
  const [plans, produce, dispatches, stock, photos, made, supplies, forecast] = await Promise.all([
    loadPlans(user.supplierId, true),
    owner ? loadProduce(user.supplierId) : [],
    loadDispatches(user.supplierId),
    owner ? loadStock(user.supplierId) : [],
    loadProductPhotos(user.supplierId),
    loadProduction(user.supplierId, addDays(today, -6)),
    loadItemStock(user.supplierId),
    owner ? loadForecast(user.supplierId) : null,
  ]);
  const madeToday = made.filter((e) => e.made_on === today).reduce((sum, e) => sum + e.units, 0);
  const madeWeek = made.reduce((sum, e) => sum + e.units, 0);
  const low = supplies.items.filter((i) => i.active && isLow(i));
  // Every thing that needs Rajesh, one row each with its light (the user, 2026-12-08: "My mix"): targets, dispatches to
  // load, supplies running low, and send plans waiting for his answer.
  const signals = [
    ...dispatchSignals(dispatches, today, "hi", (id) => `/supplier/dispatches/${id}`),
    ...(supplies.installed ? supplySignals(supplies.items, "hi", "/supplier/supplies", (i) => formatBoxes(Math.max(0, i.on_hand), i.unit as ItemUnit, null)) : []),
    ...planSignals(plans, today, "#plans"),
  ];
  const waiting = produce.filter((p) => p.status === "open").length + plans.filter((p) => p.status === "open").length;

  return (
    <div className="flex flex-col gap-4">
      <PageTitle title={owner ? "Kya karna hai" : "Dispatches"} sub={owner ? (waiting ? `${waiting} cheez ka jawab dena hai` : "Kisi jawab ka intezaar nahi") : "Scan every carton as it is loaded"} />

      <SignalBoard
        forecast={owner ? forecast : null}
        extra={signals}
        photos={photos}
        canAnswer={owner}
        lang="hi"
        label="Kya karna hai"
        allLabel="Sab"
        empty="Sab theek hai. Kuch karna baaki nahi."
        filters={[
          { key: "light:bad", label: "Abhi karo" },
          { key: "light:warn", label: "Aaj dekho" },
          { key: "due:today", label: "Aaj tak" },
          { key: "due:week", label: "Is hafte" },
          { key: "kind:target", label: "Banana hai" },
          { key: "kind:dispatch", label: "Dispatch" },
          { key: "kind:supply", label: "Supplies kam" },
        ]}
      />

      {owner ? <BookDates base="/supplier/daybook" today={today} /> : null}

      {owner && forecast ? <LinePlanCard forecast={forecast} photos={photos} canAnswer /> : null}

      {supplies.installed ? (
        <Card className="g-pad">
          <SectionHead
            title="Your factory"
            action={
              <Link href="/supplier/godown" className={buttonClass("primary")}>
                Open godown
              </Link>
            }
          />
          <div className="grid grid-cols-2 gap-x-3 gap-y-4 min-[700px]:grid-cols-4">
            <StatTile label="Made today" value={formatNumber(madeToday)} sub="pcs" />
            <StatTile label="Last 7 days" value={formatNumber(madeWeek)} sub="pcs" />
            <StatTile label="Supplies low" value={formatNumber(low.length)} sub={low.length ? low.slice(0, 2).map((i) => (owner ? i.name : staffItemName(i))).join(", ") + (low.length > 2 ? " ..." : "") : "none"} tone={low.length ? "bad" : undefined} />
          </div>
        </Card>
      ) : null}

      <Card className="g-pad">
        <SectionHead id="plans" title="What VRPRIME wants next" sub={owner ? "Make these, tell VRPRIME how far you are, and make the dispatch when ready." : "What VRPRIME has asked for next."} />
        {plans.length ? <PlanList plans={plans} who={owner ? "owner" : "scanner"} dispatchBase="/supplier/dispatches" photos={photos} /> : <p className="t-caption">No send plan from VRPRIME right now. You are told here, and by a notification, as soon as there is one.</p>}
      </Card>

      {owner && !forecast ? (
        <Card className="g-pad">
          <SectionHead title="Produce now" sub="Products under their minimum at VRPRIME, counting what is already on the way." />
          {produce.length ? <ProduceList rows={produce} canAnswer photos={photos} /> : <p className="t-caption">Nothing is below its minimum. You are told here, and by a notification, as soon as something is.</p>}
        </Card>
      ) : null}

      <MonthCartons dispatches={dispatches} />
      {owner && forecast ? (
        <>
          <LinesEditor supplierId={user.supplierId} lines={forecast.lines} />
          <ForecastTable forecast={forecast} canEdit={false} canSetLine />
        </>
      ) : owner ? <StockTable rows={stock} canSetMin={false} /> : null}
    </div>
  );
}
