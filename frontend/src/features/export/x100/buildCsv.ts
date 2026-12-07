import { localDateTime } from "../blog/dateUtils";
import type { DayStats } from "./dayStats";

export const CSV_HEADERS = [
  "day_number",
  "date",
  "pair",
  "side",
  "entry_at",
  "exit_at",
  "pips",
  "pnl_jpy",
  "rationale_memo",
  "insight",
  "next_rule",
  "daily_pnl_jpy",
  "cumulative_pnl_jpy",
] as const;

/** カンマ・改行・ダブルクォートを含む値だけを引用符で囲む（含む場合は内部の " を "" にする） */
function csvCell(value: string | number | null): string {
  const s = value === null ? "" : String(value);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** 対象日のトレード明細をCSV文字列にする（UTF-8・BOM付き・ヘッダーあり） */
export function buildCsv(stats: DayStats): string {
  const rows = stats.trades.map((t) =>
    [
      stats.dayNumber,
      stats.date,
      t.pair,
      t.side,
      localDateTime(t.entryAt, stats.timeZone),
      t.exitAt ? localDateTime(t.exitAt, stats.timeZone) : "",
      t.pips ?? "",
      t.pnlJpy ?? "",
      t.rationaleMemo ?? "",
      t.insight ?? "",
      t.nextRule ?? "",
      stats.dailyPnlJpy,
      stats.cumulativePnlJpy,
    ]
      .map(csvCell)
      .join(","),
  );
  const BOM = "﻿";
  return `${BOM}${CSV_HEADERS.join(",")}\n${rows.join("\n")}\n`;
}

export const csvFileName = (stats: DayStats): string =>
  `toremiru-x100_day${stats.dayNumber}_${stats.date}.csv`;
