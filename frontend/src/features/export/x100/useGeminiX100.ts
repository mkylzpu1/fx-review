/**
 * 100日チャレンジのX投稿文を Gemini に生成させる。
 * 実際のAPI呼び出しは手元の syncServer（backend/scripts/syncServer.ts）が行い、
 * このフックは syncServer の /gemini-x100 エンドポイントに POST するだけ。
 * APIキーはサーバー側の backend/.env.local にだけ置く。
 */

import { useMutation } from "@tanstack/react-query";
import { CANDLE_SYNC_URL } from "@/features/settings/hooks/useCandleSync";

/** syncServer（/gemini-x100）が使えない状態（起動していない・接続できない）のエラー */
export class GeminiBridgeUnreachable extends Error {}

/** Gemini側またはsyncServer側のエラー（設定未済・レート制限・障害など） */
export class GeminiGenerationFailed extends Error {}

export interface GenerateX100Input {
  /** buildPrompt() + buildCsv() を連結したテキスト（指示書＋CSV） */
  promptAndCsv: string;
  /** ユーザーが却下して修正を求めた場合、その指示と直前の生成結果 */
  revision?: {
    previousText: string;
    instruction: string;
  };
}

interface GeminiResponse {
  ok: boolean;
  text?: string;
  message?: string;
}

/**
 * syncServer の /gemini-x100 に POST して、X投稿文を1件生成する。
 * syncServer が起動していない場合は GeminiBridgeUnreachable を投げる。
 * Gemini側・設定側のエラーは GeminiGenerationFailed を投げる。
 */
async function generatePost(input: GenerateX100Input): Promise<string> {
  if (!CANDLE_SYNC_URL) {
    throw new GeminiBridgeUnreachable();
  }

  let res: Response;
  try {
    res = await fetch(`${CANDLE_SYNC_URL}/gemini-x100`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  } catch {
    throw new GeminiBridgeUnreachable();
  }

  const json = (await res.json().catch(() => null)) as GeminiResponse | null;
  if (!json) {
    throw new GeminiGenerationFailed("サーバーの応答を読めませんでした");
  }
  if (!json.ok) {
    throw new GeminiGenerationFailed(
      json.message ?? "生成できませんでした",
    );
  }
  if (!json.text) {
    throw new GeminiGenerationFailed("投稿文を取得できませんでした");
  }
  return json.text;
}

/** syncServer 経由で Gemini に X投稿文を生成させる useMutation */
export function useGeminiX100() {
  return useMutation({
    mutationFn: (input: GenerateX100Input) => generatePost(input),
  });
}
