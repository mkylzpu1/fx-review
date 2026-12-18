import { describe, expect, it } from "vitest";
import {
  TOKU_LEVEL_OPTIONS,
  levelLabel,
  resolveLevel,
  weightedLength,
} from "../tokuLevels";

describe("resolveLevel", () => {
  it("レベルを選んでいればそのまま返す", () => {
    expect(resolveLevel(4, () => 0)).toBe(4);
  });

  it("ランダムは1〜5のどれかになり、端も出る", () => {
    expect(resolveLevel("random", () => 0)).toBe(1);
    expect(resolveLevel("random", () => 0.5)).toBe(3);
    expect(resolveLevel("random", () => 0.999)).toBe(5);
  });
});

describe("levelLabel / TOKU_LEVEL_OPTIONS", () => {
  it("1〜5の5段階。最大はMAX", () => {
    expect(TOKU_LEVEL_OPTIONS.map((o) => o.value)).toEqual([1, 2, 3, 4, 5]);
    expect(levelLabel(1)).toBe("マイルド");
    expect(levelLabel(5)).toBe("MAX");
  });
});

describe("weightedLength（Xの数え方）", () => {
  it("半角英数は1、全角は2、絵文字も2", () => {
    expect(weightedLength("FX")).toBe(2);
    expect(weightedLength("ワシ")).toBe(4);
    expect(weightedLength("💰")).toBe(2);
    expect(weightedLength("#FX 損切り")).toBe(4 + 6);
  });

  it("全角140字がちょうど上限（280）", () => {
    expect(weightedLength("あ".repeat(140))).toBe(280);
  });
});
