"use server";

import { getPortalUser } from "@/lib/auth";
import { runsPortal, seesPrices } from "@/lib/types";
import type { BotData } from "@/lib/helper-bot";
import { supplyDaysLeft } from "@/lib/production";
import { dispatchSignals, targetSignals } from "@/lib/signals";
import { formatBoxes, isLow } from "@/lib/supplies";
import { addDays, todayIST } from "@/lib/format";
import { loadDispatches, loadForecast } from "@/server/supplier-data";
import { loadItemMoves, loadItemStock, loadReadyStock } from "@/server/supplies-data";

/** What Rajesh's helper answers from: his supplies, ready stock, targets and dispatches. The owner and his manager. */
export async function helperData(): Promise<BotData | null> {
  const user = await getPortalUser();
  if (!user || !runsPortal(user.role) || !user.supplierId) return null;
  const today = todayIST();
  const [supplies, ready, forecast, dispatches, moves] = await Promise.all([
    loadItemStock(user.supplierId),
    loadReadyStock(user.supplierId),
    loadForecast(user.supplierId),
    loadDispatches(user.supplierId, 10),
    loadItemMoves(user.supplierId, addDays(today, -29)),
  ]);
  const active = supplies.items.filter((i) => i.active);
  const left = supplyDaysLeft(active, moves, today);
  return {
    prices: seesPrices(user.role),
    supplies: active.map((i) => ({
      name: i.name,
      also: [i.simple_name, i.simple_name_hi, i.simple_name_mr].filter((s): s is string => Boolean(s)),
      stock: formatBoxes(Math.max(0, i.on_hand), i.unit, i.box_qty),
      low: isLow(i),
      daysLeft: left.get(i.id) ?? null,
    })),
    products: ready.rows.filter((r) => r.active).map((r) => ({ name: r.name, ready: r.ready, made7: r.made_7d })),
    targets: forecast ? targetSignals(forecast, "hi") : [],
    dispatches: dispatchSignals(
      dispatches.filter((d) => d.status === "planned" || d.status === "loading"),
      today,
      "hi",
      (id) => `/supplier/dispatches/${id}`,
    ),
  };
}
