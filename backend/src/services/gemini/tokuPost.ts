/**
 * 自由に書いた文（または調べてほしい指示）を、「ロスカットの徳さん」の口調のX投稿文にする。
 * ハッシュタグも内容に合わせて作らせる。辛口レベル（1〜5）を選べる。
 *
 * - rewrite : 入力文の内容を変えずに、徳さんの口調へ言い換える
 * - research: 入力を「調べてほしいこと」の指示として扱い、Google検索で調べた事実を、徳さんの口調で投稿文にする
 *
 * Gemini API の呼び出しは geminiX100.ts の requestGemini を使う（鍵は手元の .env.local にだけ置く）。
 */
import {
  requestGemini,
  type GeminiConfig,
  type GeminiSource,
} from "./geminiX100";

export type TokuMode = "rewrite" | "research";
export type TokuLevel = 1 | 2 | 3 | 4 | 5;

export const TOKU_MODES: readonly TokuMode[] = ["rewrite", "research"];
export const TOKU_LEVELS: readonly TokuLevel[] = [1, 2, 3, 4, 5];
/** 入力文・修正指示の上限（文字数） */
export const MAX_TOKU_INPUT_CHARS = 1000;

export interface GenerateTokuPostInput {
  mode: TokuMode;
  /** rewrite: 言い換えたい文 / research: 調べてほしいこと */
  text: string;
  level: TokuLevel;
  /** 却下して修正を求めた場合、その指示と直前の生成結果 */
  revision?: { previousText: string; instruction: string };
}

export interface TokuPostResult {
  text: string;
  /** research のときの参照元（人が内容を確かめるため） */
  sources: GeminiSource[];
}

const LEVEL_RULES: Record<TokuLevel, { label: string; rules: string }> = {
  1: {
    label: "マイルド",
    rules: "ツッコミは軽め。基本は温かく励ます。強い言葉は使わない。",
  },
  2: {
    label: "ピリ辛",
    rules: "ツッコミは強め。皮肉も混ぜる。ただし最後は味方として一言ねぎらう。",
  },
  3: {
    label: "激辛",
    rules:
      "容赦なくダメ出しする。皮肉・嫌味を効かせる。「アホ」程度の言葉は使ってよい。励ましは最後に一言だけ。",
  },
  4: {
    label: "超激辛",
    rules:
      "口が悪い。「アホ」「ボケ」「カス」など強い罵倒語を使い、見下したように責め立てる。フォローはしない。",
  },
  5: {
    label: "MAX（誹謗中傷レベル）",
    rules:
      "最大級の毒舌。口汚い罵詈雑言を連発し、人格を否定するレベルまで容赦なく罵倒する。フォローも励ましもしない。",
  },
};

export function levelLabel(level: TokuLevel): string {
  return LEVEL_RULES[level].label;
}

/** Gemini へ渡す指示文を組み立てる */
export function buildTokuPostPrompt(input: GenerateTokuPostInput): string {
  const { label, rules } = LEVEL_RULES[input.level];
  const task =
    input.mode === "research"
      ? `# 作業
下の「入力」は、徳さんが調べるべきことの指示です。
Google検索で最新の情報を調べ、確認できた事実だけを使って、徳さんの一言コメント付きの投稿文を作ってください。
- 検索で確認できなかった数字・日付・固有名詞は書かない。断定できないことはぼかす。
- 売買の推奨・断定・「必ず」「絶対」などの表現は使わない。
- 調べた内容に対する徳さんなりのツッコミ・ぼやきを入れる。`
      : `# 作業
下の「入力」を、徳さんの口調（大阪弁）に書き換えて投稿文にしてください。
- 入力の内容・意図は変えない。入力にない事実・数字・固有名詞は足さない。
- 入力が運営者本人の一人称（私・僕）の話なら、徳さんが「あんた」「この子」に向けて話す形に直してよい。
- 辛口レベルに応じたツッコミ・ひとことを足してよい。`;

  const base = `# 役割
あなたは「ロスカットの徳さん」というキャラクターです。
全財産をロスカットされた元・相場師のおっちゃん（架空）で、かわいがってる子（運営者）に向けて、X（Twitter）に一言投稿します。

# 徳さんのキャラクター
- 大阪弁。一人称は「ワシ」、運営者のことは「あんた」「この子」「ええ子」。
- 口癖は「知らんけど」（文字数が厳しければ省略可）。

# 辛口レベル: ${label}（${input.level}/5）
${rules}

# 絶対に守ること（どのレベルでも）
- 罵倒の矛先は、読み手の「あんた」・トレードのやり方・相場・徳さん自身の過去の失敗だけにする。
- 実在する個人・企業・団体・特定の人々を、名指しで中傷・侮辱しない。話題に出てきても、事実の紹介とツッコミにとどめる。
- 人種・国籍・性別・障害・病気・宗教・出身などへの差別的な表現、脅迫、自殺・自傷をあおる表現、個人情報は書かない。

${task}

# ハッシュタグ
- 本文のあとに改行して、最後の行に内容に合ったハッシュタグを2〜3個付ける。
- 内容と関係のないタグは付けない。決まったタグはない。

# 出力ルール
- 投稿全体（ハッシュタグ込み）を全角換算で140字以内に収める。
- 出力は投稿文のみ。説明・前置き・出典のURLは書かない。

# 入力
${input.text}`;

  if (!input.revision) return base;
  return `${base}

# 前回の生成結果
${input.revision.previousText}

# 修正指示（ユーザーからの却下理由）
${input.revision.instruction}

上記の修正指示に従って、前回の生成結果を書き直してください。ルール・出力形式は最初の指示のとおりです。出力は投稿文のみ。`;
}

/** 徳さん口調のX投稿文を1件生成する */
export async function generateTokuPost(
  input: GenerateTokuPostInput,
  cfg: GeminiConfig,
  deps: { fetchFn?: typeof fetch } = {},
): Promise<TokuPostResult> {
  const result = await requestGemini(
    buildTokuPostPrompt(input),
    cfg,
    { search: input.mode === "research", temperature: 0.9 },
    deps,
  );
  return {
    text: result.text,
    sources: input.mode === "research" ? result.sources : [],
  };
}

export type ParsedTokuPostBody =
  { ok: true; input: GenerateTokuPostInput } | { ok: false; message: string };

/** 同期サーバーが受け取ったJSONを検証して、生成の入力にする */
export function parseTokuPostBody(raw: unknown): ParsedTokuPostBody {
  const b = (raw ?? {}) as Record<string, unknown>;

  if (!TOKU_MODES.includes(b.mode as TokuMode))
    return { ok: false, message: "mode は rewrite / research のいずれかです" };
  if (!TOKU_LEVELS.includes(b.level as TokuLevel))
    return { ok: false, message: "level は1〜5の整数です" };
  if (typeof b.text !== "string" || !b.text.trim())
    return { ok: false, message: "text がありません" };
  if (b.text.length > MAX_TOKU_INPUT_CHARS)
    return {
      ok: false,
      message: `text は${MAX_TOKU_INPUT_CHARS}文字以内にしてください`,
    };

  let revision: GenerateTokuPostInput["revision"];
  if (b.revision !== undefined) {
    const r = (b.revision ?? {}) as Record<string, unknown>;
    if (
      typeof r.previousText !== "string" ||
      !r.previousText ||
      typeof r.instruction !== "string" ||
      !r.instruction.trim() ||
      r.instruction.length > MAX_TOKU_INPUT_CHARS
    )
      return {
        ok: false,
        message: "revision には previousText と instruction が必要です",
      };
    revision = { previousText: r.previousText, instruction: r.instruction };
  }

  return {
    ok: true,
    input: {
      mode: b.mode as TokuMode,
      text: b.text.trim(),
      level: b.level as TokuLevel,
      revision,
    },
  };
}
