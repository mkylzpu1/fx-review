import { describe, expect, it } from "vitest";
import { makeTrade } from "../../blog/__tests__/fixtures";
import { buildDayStats, isWithinChallenge } from "../dayStats";

const TZ = "Asia/Tokyo";

describe("isWithinChallenge", () => {
  it("CHALLENGE_START 当日は true", () => {
    expect(isWithinChallenge("2026-10-01")).toBe(true);
  });
  it("CHALLENGE_START より前は false", () => {
    expect(isWithinChallenge("2026-09-30")).toBe(false);
  });
});

describe("buildDayStats", () => {
  it("CHALLENGE_START 当日は dayNumber === 1、翌日は 2", () => {
    const s1 = buildDayStats([], "2026-10-01", TZ);
    const s2 = buildDayStats([], "2026-10-02", TZ);
    expect(s1.dayNumber).toBe(1);
    expect(s2.dayNumber).toBe(2);
  });

  it("累計損益は、対象日単体の損益とは別に、期間内の全トレードから計算する", () => {
    const trades = [
      makeTrade({
        entryAt: "2026-10-01T01:00:00.000Z",
        exitAt: "2026-10-01T02:00:00.000Z",
        pnlJpy: 1000,
        pips: 10,
      }),
      makeTrade({
        entryAt: "2026-10-02T01:00:00.000Z",
        exitAt: "2026-10-02T02:00:00.000Z",
        pnlJpy: -500,
        pips: -5,
      }),
      makeTrade({
        entryAt: "2026-10-03T01:00:00.000Z",
        exitAt: "2026-10-03T02:00:00.000Z",
        pnlJpy: 2000,
        pips: 20,
      }),
    ];
    const stats = buildDayStats(trades, "2026-10-03", TZ);
    expect(stats.dailyPnlJpy).toBe(2000);
    expect(stats.cumulativePnlJpy).toBe(2500);
    expect(stats.dailyPnlJpy).not.toBe(stats.cumulativePnlJpy);
    expect(stats.tradeCount).toBe(1);
  });

  it("対象日にトレードが無ければ0件・損益0になる", () => {
    const trades = [
      makeTrade({
        entryAt: "2026-10-01T01:00:00.000Z",
        exitAt: "2026-10-01T02:00:00.000Z",
        pnlJpy: 1000,
      }),
    ];
    const stats = buildDayStats(trades, "2026-10-05", TZ);
    expect(stats.tradeCount).toBe(0);
    expect(stats.dailyPnlJpy).toBe(0);
    expect(stats.cumulativePnlJpy).toBe(1000);
  });

  it("未決済（open）は損益の集計に含めない", () => {
    const trades = [
      makeTrade({
        entryAt: "2026-10-01T01:00:00.000Z",
        exitAt: null,
        status: "open",
        pnlJpy: null,
        pips: null,
      }),
    ];
    const stats = buildDayStats(trades, "2026-10-01", TZ);
    expect(stats.tradeCount).toBe(0);
    expect(stats.dailyPnlJpy).toBe(0);
    expect(stats.cumulativePnlJpy).toBe(0);
  });
});
