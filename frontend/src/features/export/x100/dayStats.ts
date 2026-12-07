import type { Trade } from "@/features/trades/types";
import { summarizeDay } from "../blog/buildDayJson";
import { daysInclusive, localDate } from "../blog/dateUtils";
import { groupByDay, isTargetStatus } from "../blog/groupByDay";
import { CHALLENGE_START } from "./challengeConfig";

export interface DayStats {
  date: string;
  timeZone: string;
  /** CHALLENGE_START を 1 とした日数。date が CHALLENGE_START より前なら 0 以下になる */
  dayNumber: number;
  trades: Trade[];
  tradeCount: number;
  wins: number;
  losses: number;
  /** 対象日の決済済み損益合計（決済済みが0件なら0） */
  dailyPnlJpy: number;
  /** CHALLENGE_START 〜 対象日までの決済済み損益合計（0件なら0） */
  cumulativePnlJpy: number;
}

/** date が CHALLENGE_START 以降か（チャレンジ対象日かどうか） */
export function isWithinChallenge(date: string): boolean {
  return date >= CHALLENGE_START;
}

/**
 * CHALLENGE_START 〜 date の範囲で取得済みの全トレードから、
 * 対象日の明細と、対象日・累計の損益集計を作る。副作用なしの純関数。
 */
export function buildDayStats(
  trades: readonly Trade[],
  date: string,
  timeZone: string,
): DayStats {
  const dayNumber = daysInclusive(CHALLENGE_START, date);
  const dayGroup = groupByDay(trades, {
    timeZone,
    from: date,
    to: date,
    includeOpen: false,
  });
  const dayTrades = dayGroup[0]?.trades ?? [];
  const daySummary = summarizeDay(dayTrades);

  const cumulative = trades.filter((t) => {
    if (!isTargetStatus(t, false)) return false;
    const d = localDate(t.entryAt, timeZone);
    return d >= CHALLENGE_START && d <= date;
  });
  const cumulativePnlJpy = cumulative.reduce(
    (sum, t) => sum + (t.pnlJpy ?? 0),
    0,
  );

  return {
    date,
    timeZone,
    dayNumber,
    trades: dayTrades,
    tradeCount: daySummary.tradeCount,
    wins: daySummary.wins,
    losses: daySummary.losses,
    dailyPnlJpy: daySummary.totalPnlJpy ?? 0,
    cumulativePnlJpy,
  };
}
