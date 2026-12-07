import { CHALLENGE_TOTAL_DAYS } from "./challengeConfig";
import type { DayStats } from "./dayStats";

/** 月/日 表記（date は YYYY-MM-DD） */
function monthDay(date: string): string {
  const [, m, d] = date.split("-");
  return `${Number(m)}/${Number(d)}`;
}

/** +3,200円 / -1,500円 のような、符号つき・3桁区切りの金額表記 */
function signedYen(n: number): string {
  const sign = n < 0 ? "-" : "+";
  return `${sign}${Math.abs(Math.round(n)).toLocaleString("ja-JP")}円`;
}

/**
 * Geminiへ渡す指示書（プロンプト）本文。このあとにCSV文字列を続けて1つのテキストにする。
 * ユーザーが指定したツイート例のフォーマットを厳守させる。
 */
export function buildPrompt(stats: DayStats): string {
  const resultEmoji = stats.dailyPnlJpy > 0 ? "✅" : "❌";
  return `# 役割
あなたはFXトレーダーの「100日チャレンジ」アカウント運用を手伝うアシスタントです。
以下のCSV（その日のトレード明細）から、X（Twitter）に投稿する1件の投稿文を作成してください。

# 出力フォーマット（厳守・この構造を変えない）
初心者FXトレーダーの100日チャレンジ
【Day${stats.dayNumber}/${CHALLENGE_TOTAL_DAYS}】${monthDay(stats.date)} トレード結果
💰損益: ${signedYen(stats.dailyPnlJpy)}(累計: ${signedYen(stats.cumulativePnlJpy)})
📊通貨: (通貨ペアの日本語表記) / 根拠: (一番印象的だったトレードの根拠を要約)
${resultEmoji} 結果: (一言で反省or良かった点)

詳しい振り返りはこちら👇(リプ欄にブログリンク)
#FX #FX初心者 #トレード記録

# ルール
- 1行目の Day番号・日付・2行目の損益・累計・結果の絵文字（${resultEmoji}）は、上の値のとおり出力する（計算し直さない）。
- 「📊通貨」「根拠」「結果」の一言は、CSVの pair・rationale_memo・insight・next_rule から、人間が書いたような自然な日本語で要約する。CSVに無い金額・通貨ペア・手法を創作しない。
- 通貨ペアが複数あるときは「/」区切りで列挙するか、最も取引回数が多いものを代表させる（判断してよい）。
- 投稿は全角で120字程度に収める。
- 行構成・絵文字・ハッシュタグ（#FX #FX初心者 #トレード記録）は変更しない。
- 出力は投稿文のみ。説明や前置きは書かない。

# データ（CSV。1行目はヘッダー）
`;
}
