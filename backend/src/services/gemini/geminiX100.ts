/**
 * 100日チャレンジのX投稿文を、Gemini APIに生成させる。
 * 鍵（APIキー）は手元の backend/.env.local にだけ置く。AWSのLambdaでは動かさない（手元の同期サーバー用）。
 * 考え方は kvPublisher.ts と同じ（鍵を画面側に渡さず、手元のサーバーだけが持つ）。
 *
 * Gemini API の呼び出し本体は requestGemini() にまとめてあり、
 * 徳さん口調のX投稿（tokuPost.ts）も同じ関数を使う。
 */

// gemini-2.5-flash は廃止済み（自動で gemini-3.5-flash-lite にルーティングされる）。
// 明示的に後継モデルを指定する。
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

/**
 * Google検索つき生成（調べて投稿）に使うモデルの既定値。
 * 無料枠では「Gemini 3 以降」の検索つき生成の上限が0なので、検索には 2.5 系を使う。
 */
export const DEFAULT_GEMINI_SEARCH_MODEL = "gemini-2.5-flash-lite";

export interface GeminiConfig {
  apiKey: string;
  model: string;
  /** 検索つき生成に使うモデル（省略時は model） */
  searchModel?: string;
}

/** 公開の設定が足りない（.env.local に書かれていない）とき */
export class GeminiNotConfigured extends Error {}
/** 生成の依頼が通らなかった（Gemini側のエラー・ネットワーク断など） */
export class GeminiRequestFailed extends Error {}

export const GEMINI_ENV_KEYS = ["GEMINI_API_KEY"] as const;

/** 環境変数から設定を読む。APIキーが無ければ null */
export function loadGeminiConfig(
  env: Record<string, string | undefined> = process.env,
): GeminiConfig | null {
  const apiKey = (env.GEMINI_API_KEY ?? "").trim();
  if (!apiKey) return null;
  const model = (env.GEMINI_MODEL ?? "").trim() || DEFAULT_GEMINI_MODEL;
  const searchModel =
    (env.GEMINI_SEARCH_MODEL ?? "").trim() || DEFAULT_GEMINI_SEARCH_MODEL;
  return { apiKey, model, searchModel };
}

export interface GenerateX100PostInput {
  /** buildPrompt() + buildCsv() を連結したテキスト（指示書＋CSV） */
  promptAndCsv: string;
  /** ユーザーが却下して修正を求めた場合、その指示と直前の生成結果 */
  revision?: {
    previousText: string;
    instruction: string;
  };
}

/** Gemini へ渡す最終的なユーザーテキストを組み立てる */
export function buildGeminiUserText(input: GenerateX100PostInput): string {
  if (!input.revision) return input.promptAndCsv;
  return `${input.promptAndCsv}

# 前回の生成結果
${input.revision.previousText}

# 修正指示（ユーザーからの却下理由）
${input.revision.instruction}

上記の修正指示に従って、前回の生成結果を書き直してください。出力フォーマット・ルールは最初の指示書のとおりです。出力は投稿文のみ。`;
}

interface GeminiApiResponse {
  candidates?: {
    content?: { parts?: { text?: string }[] };
    finishReason?: string;
    groundingMetadata?: {
      groundingChunks?: { web?: { uri?: string; title?: string } }[];
    };
  }[];
  promptFeedback?: { blockReason?: string };
}

/** Google検索で調べたときの参照元（人が内容を確かめるために画面へ出す） */
export interface GeminiSource {
  title: string;
  uri: string;
}

export interface GeminiResult {
  text: string;
  /** search を有効にしたときだけ入る。重複は除き、最大5件 */
  sources: GeminiSource[];
}

export interface RequestGeminiOptions {
  /** true なら Google 検索で調べさせてから答えさせる（根拠つき生成） */
  search?: boolean;
  temperature?: number;
  /** 指定すると cfg.model の代わりにこのモデルを使う */
  model?: string;
}

const MAX_SOURCES = 5;

/** 生成結果の前後の空白・コードフェンス・囲み引用符を落とす */
export function cleanGeneratedText(raw: string): string {
  let text = raw.trim();
  text = text.replace(/^```[a-zA-Z]*\n?/, "").replace(/\n?```$/, "");
  text = text.trim();
  if (
    text.length >= 2 &&
    ((text.startsWith('"') && text.endsWith('"')) ||
      (text.startsWith("「") && text.endsWith("」")))
  ) {
    text = text.slice(1, -1).trim();
  }
  return text;
}

function pickSources(json: GeminiApiResponse): GeminiSource[] {
  const chunks =
    json.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const seen = new Set<string>();
  const sources: GeminiSource[] = [];
  for (const c of chunks) {
    const uri = c.web?.uri;
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    sources.push({ title: c.web?.title || uri, uri });
    if (sources.length >= MAX_SOURCES) break;
  }
  return sources;
}

/**
 * Gemini APIを呼び出し、テキストを1件生成する（エラーは分かる文面の GeminiRequestFailed にする）。
 * 鍵はエラー文面に出さない。
 */
export async function requestGemini(
  userText: string,
  cfg: GeminiConfig,
  opts: RequestGeminiOptions = {},
  deps: { fetchFn?: typeof fetch } = {},
): Promise<GeminiResult> {
  const fetchFn = deps.fetchFn ?? fetch;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(opts.model ?? cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;

  let res: Response;
  try {
    res = await fetchFn(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: userText }] }],
        generationConfig: { temperature: opts.temperature ?? 0.7 },
        ...(opts.search ? { tools: [{ google_search: {} }] } : {}),
      }),
    });
  } catch {
    throw new GeminiRequestFailed(
      "Geminiに接続できませんでした。ネットワークを確認してください",
    );
  }

  if (!res.ok) {
    let detail = "";
    try {
      const json = (await res.json()) as { error?: { message?: string } };
      detail = json.error?.message ?? "";
    } catch {
      // 本文が読めなくても、ステータスだけで伝える
    }
    if (res.status === 401 || res.status === 403) {
      throw new GeminiRequestFailed(
        "Geminiの鍵（APIキー）が使えません。GEMINI_API_KEY を確認してください",
      );
    }
    if (res.status === 429) {
      // 429 は「回数の制限」だけでなく、検索つき生成の枠が無いときにも返る。
      // 原因を切り分けられるよう、Gemini側の説明をそのまま添える
      throw new GeminiRequestFailed(
        `Geminiのレート制限に達しました。しばらく待ってから試してください${detail ? `（Gemini: ${detail.slice(0, 300)}）` : ""}`,
      );
    }
    if (res.status >= 500) {
      throw new GeminiRequestFailed(
        "Geminiが一時的に利用できません（障害の可能性）。しばらく待ってから試してください",
      );
    }
    throw new GeminiRequestFailed(
      `Geminiへの依頼に失敗しました（${res.status}${detail ? `: ${detail}` : ""}）`,
    );
  }

  let json: GeminiApiResponse;
  try {
    json = (await res.json()) as GeminiApiResponse;
  } catch {
    throw new GeminiRequestFailed("Geminiの応答を読めませんでした");
  }

  if (json.promptFeedback?.blockReason) {
    throw new GeminiRequestFailed(
      `Geminiが内容を生成しませんでした（理由: ${json.promptFeedback.blockReason}）`,
    );
  }

  // 検索つきの応答は本文が複数のpartに分かれることがあるので、テキストをすべてつなぐ
  const text = (json.candidates?.[0]?.content?.parts ?? [])
    .map((p) => p.text ?? "")
    .join("");
  if (!text) {
    throw new GeminiRequestFailed("Geminiから投稿文を取得できませんでした");
  }

  return { text: cleanGeneratedText(text), sources: pickSources(json) };
}

/**
 * Gemini APIを呼び出し、100日チャレンジ用のX投稿文を1件生成する。
 * promptAndCsv（指示書＋CSV）に、却下時は修正指示と前回の生成結果も添えて渡す。
 */
export async function generateX100Post(
  input: GenerateX100PostInput,
  cfg: GeminiConfig,
  deps: { fetchFn?: typeof fetch } = {},
): Promise<string> {
  const { text } = await requestGemini(
    buildGeminiUserText(input),
    cfg,
    {},
    deps,
  );
  return text;
}
