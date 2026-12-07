import { describe, expect, it } from "vitest";
import { makeTrade } from "../../blog/__tests__/fixtures";
import { buildPrompt } from "../buildPrompt";
import { buildDayStats } from "../dayStats";

const TZ = "Asia/Tokyo";

describe("buildPrompt", () => {
  it("損益がプラスなら✅、マイナスなら❌になる", () => {
    const win = buildDayStats(
      [
        makeTrade({
          entryAt: "2026-10-01T01:00:00.000Z",
          exitAt: "2026-10-01T02:00:00.000Z",
          pnlJpy: 1000,
        }),
      ],
      "2026-10-01",
      TZ,
    );
    const lose = buildDayStats(
      [
        makeTrade({
          entryAt: "2026-10-01T01:00:00.000Z",
          exitAt: "2026-10-01T02:00:00.000Z",
          pnlJpy: -1000,
        }),
      ],
      "2026-10-01",
      TZ,
    );
    expect(buildPrompt(win)).toContain("✅ 結果:");
    expect(buildPrompt(lose)).toContain("❌ 結果:");
  });

  it("Day番号・日付・金額（符号つき3桁区切り）がテンプレートに入る", () => {
    const stats = buildDayStats(
      [
        makeTrade({
          entryAt: "2026-12-07T01:00:00.000Z",
          exitAt: "2026-12-07T02:00:00.000Z",
          pnlJpy: 3200,
        }),
      ],
      "2026-12-07",
      TZ,
    );
    const prompt = buildPrompt(stats);
    expect(prompt).toContain(`【Day${stats.dayNumber}/100】12/7 トレード結果`);
    expect(prompt).toContain("+3,200円");
  });

  it("固定のハッシュタグ・文言が欠けない", () => {
    const stats = buildDayStats([], "2026-10-01", TZ);
    const prompt = buildPrompt(stats);
    expect(prompt).toContain("#FX #FX初心者 #トレード記録");
    expect(prompt).toContain("リプ欄にブログリンク");
  });
});
