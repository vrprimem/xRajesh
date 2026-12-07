// Made-up numbers for the dev preview of Rajesh's dashboard (targets, lines, days of stock). Dates are counted from
// today, so the sample always reads as live.

import { parseForecast, type Forecast } from "@/lib/forecast";
import { addDays } from "@/lib/format";

const line = (id: string, name: string, daily_units: number, position: number) => ({ id, name, daily_units, position });

export function forecastSample(today: string): Forecast {
  const d = (n: number) => addDays(today, n);
  const at = (n: number) => `${d(n)}T04:40:00Z`;
  const p = (o: Record<string, unknown>) => ({ linked: true, transit: 0, sold_days: 14, request: null, below_min_on: null, ...o });
  return parseForecast(
    {
      today,
      synced_at: `${today}T05:30:00Z`,
      lines: [line("l1", "Rat Balls", 5000, 1), line("l2", "Scratch removers", 3000, 2), line("l3", "Repellents 250 ml", 2000, 3), line("l4", "100 ml bottles", 2000, 4), line("l5", "500 ml cleaners", 2000, 5)],
      products: [
        p({ product_id: "rat", name: "Rat Balls", line_id: "l1", units_per_carton: 90, stock: 1980, min_units: 5000, sold_per_day: 860, days_left: 2.3, runs_out_on: d(2), urgency: "urgent",
            request: { id: "t1", status: "accepted", target: 10080, make_by: d(2), raised_at: at(-1), responded_at: at(0) } }),
        p({ product_id: "lizard", name: "New Lizard Repellent", line_id: "l3", units_per_carton: 82, stock: 3100, transit: 1640, min_units: 6000, sold_per_day: 720, days_left: 6.6, runs_out_on: d(6), urgency: "soon",
            request: { id: "t2", status: "open", target: 10004, make_by: d(6), raised_at: at(0), responded_at: null } }),
        p({ product_id: "cockroach", name: "Cockroach Repellent", line_id: "l3", units_per_carton: 82, stock: 2600, min_units: 4000, sold_per_day: 410, days_left: 6.3, runs_out_on: d(6), urgency: "soon",
            request: { id: "t3", status: "open", target: 10004, make_by: d(6), raised_at: at(0), responded_at: null } }),
        p({ product_id: "scratch", name: "Scratch 150", line_id: "l2", units_per_carton: 119, stock: 900, min_units: 3000, sold_per_day: null, sold_days: 2, days_left: null, runs_out_on: null, urgency: "unknown",
            request: { id: "t4", status: "open", target: 10115, make_by: null, raised_at: at(0), responded_at: null } }),
        p({ product_id: "allinone", name: "New All in One", line_id: "l4", units_per_carton: 82, stock: 7400, min_units: 5000, sold_per_day: 480, days_left: 15.4, runs_out_on: d(15), below_min_on: d(5), urgency: "planned" }),
        p({ product_id: "bedbug", name: "New Bedbug", line_id: "l4", units_per_carton: 82, stock: 12300, min_units: 4000, sold_per_day: 350, days_left: 35.1, runs_out_on: d(35), below_min_on: d(23), urgency: "planned" }),
        p({ product_id: "fabric", name: "Fabric Stain Remover", line_id: "l5", units_per_carton: 148, stock: 8800, transit: 7844, min_units: 6000, sold_per_day: 900, days_left: 18.5, runs_out_on: d(18), below_min_on: d(11), urgency: "planned" }),
        p({ product_id: "oldall", name: "Old All in One", line_id: null, units_per_carton: 82, stock: 5100, min_units: null, sold_per_day: 0, days_left: null, runs_out_on: null, urgency: "unknown" }),
      ],
    },
    today,
  );
}
