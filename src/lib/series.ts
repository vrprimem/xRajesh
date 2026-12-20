// One name for a dispatch, its challan and its bill (the user, 2026-12-20: "change the dispatch 19 name as B-01 as well
// as challan and bill number will be same as dispatch name"). A dispatch in the series carries a challan number n and is
// called B-01, B-02 ... B-100; one made before the series keeps "Dispatch 18". The database's private.series_code makes
// the same codes for the bills. Labels still print the dispatch's own number, which the inventory software reads.

/** "B-01" for 1, "B-100" for 100. */
export function seriesCode(n: number): string {
  return `B-${n < 10 ? `0${n}` : n}`;
}

/** What a dispatch is called: its code in the series, else "Dispatch 18". */
export function dispatchName(d: { number: number; challan_no?: number | null }): string {
  return d.challan_no ? seriesCode(d.challan_no) : `Dispatch ${d.number}`;
}
