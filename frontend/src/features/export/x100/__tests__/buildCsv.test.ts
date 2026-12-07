import { describe, expect, it } from "vitest";
import { makeTrade } from "../../blog/__tests__/fixtures";
import { buildCsv, csvFileName, CSV_HEADERS } from "../buildCsv";
import { buildDayStats } from "../dayStats";

const TZ = "Asia/Tokyo";

describe("buildCsv", () => {
  it("BOM付きで、ヘッダー行が仕様どおりの順になる", () => {
    const stats = buildDayStats([], "2026-10-01", TZ);
    const csv = buildCsv(stats);
    expect(csv.startsWith("﻿")).toBe(true);
    const headerLine = csv.slice(1).split("\n")[0];
    expect(headerLine).toBe(CSV_HEADERS.join(","));
  });

  it("カンマ・改行・ダブルクォートを含むメモをエスケープする", () => {
    const trades = [
      makeTrade({
        entryAt: "2026-10-01T01:00:00.000Z",
        exitAt: "2026-10-01T02:00:00.000Z",
        rationaleMemo: 'ウェッジ,ブレイク"狙い"\n反発待ち',
      }),
    ];
    const stats = buildDayStats(trades, "2026-10-01", TZ);
    const csv = buildCsv(stats);
    expect(csv).toContain('"ウェッジ,ブレイク""狙い""\n反発待ち"');
  });

  it("day_number・daily_pnl_jpy・cumulative_pnl_jpy は全行で同じ値", () => {
    const trades = [
      makeTrade({
        entryAt: "2026-10-01T01:00:00.000Z",
        exitAt: "2026-10-01T02:00:00.000Z",
        pnlJpy: 1000,
      }),
      makeTrade({
        entryAt: "2026-10-01T03:00:00.000Z",
        exitAt: "2026-10-01T04:00:00.000Z",
        pnlJpy: 500,
      }),
    ];
    const stats = buildDayStats(trades, "2026-10-01", TZ);
    const csv = buildCsv(stats);
    const rows = csv.trim().split("\n").slice(1);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.startsWith("1,2026-10-01,")).toBe(true);
      expect(row.endsWith(",1500,1500")).toBe(true);
    }
  });

  it("ファイル名は toremiru-x100_day{N}_{date}.csv", () => {
    const stats = buildDayStats([], "2026-12-07", TZ);
    expect(csvFileName(stats)).toBe(
      `toremiru-x100_day${stats.dayNumber}_2026-12-07.csv`,
    );
  });
});
