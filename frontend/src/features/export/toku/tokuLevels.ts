/** 徳さん口調のX投稿：辛口レベルの定義と、Xの文字数の数え方 */

export type TokuLevel = 1 | 2 | 3 | 4 | 5;
export type TokuLevelChoice = TokuLevel | "random";
export type TokuMode = "rewrite" | "research";

export const TOKU_LEVEL_OPTIONS: readonly {
  value: TokuLevel;
  label: string;
  hint: string;
}[] = [
  { value: 1, label: "マイルド", hint: "ツッコミは軽め。基本は励ます" },
  { value: 2, label: "ピリ辛", hint: "ツッコミ強め。皮肉も混ぜるが最後は味方" },
  { value: 3, label: "激辛", hint: "容赦ないダメ出し。皮肉・嫌味たっぷり" },
  {
    value: 4,
    label: "超激辛",
    hint: "口が悪い。「アホ」「ボケ」で責め立てる。フォローなし",
  },
  {
    value: 5,
    label: "MAX",
    hint: "誹謗中傷レベルの毒舌。口汚い罵倒でフォローなし",
  },
];

export const RANDOM_HINT = "1〜5からランダム（生成のたびに引き直します）";

export function levelLabel(level: TokuLevel): string {
  return TOKU_LEVEL_OPTIONS.find((o) => o.value === level)?.label ?? "";
}

/** 「ランダム」なら1〜5から引く。引いた結果を画面に出せるよう、送る前に画面側で決める */
export function resolveLevel(
  choice: TokuLevelChoice,
  rand: () => number = Math.random,
): TokuLevel {
  if (choice !== "random") return choice;
  return (Math.floor(rand() * 5) + 1) as TokuLevel;
}

/** Xの無料アカウントの上限（全角140字 = 重み280） */
export const X_MAX_WEIGHTED_LENGTH = 280;

/** Xの数え方：半角英数などは1、全角・絵文字などは2 */
export function weightedLength(text: string): number {
  let total = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    const light =
      c <= 4351 ||
      (c >= 8192 && c <= 8205) ||
      (c >= 8208 && c <= 8223) ||
      (c >= 8242 && c <= 8247);
    total += light ? 1 : 2;
  }
  return total;
}
