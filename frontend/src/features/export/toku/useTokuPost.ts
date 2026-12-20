/**
 * 徳さん口調のX投稿文を Gemini に生成させる。
 * 実際のAPI呼び出しは手元の syncServer（backend/scripts/syncServer.ts）が行い、
 * このフックは syncServer の /gemini-toku-post エンドポイントに POST するだけ。
 * APIキーはサーバー側の backend/.env.local にだけ置く。
 */

import { useMutation } from "@tanstack/react-query";
import { CANDLE_SYNC_URL } from "@/features/settings/hooks/useCandleSync";
import {
  GeminiBridgeUnreachable,
  GeminiGenerationFailed,
} from "../x100/useGeminiX100";
import type { TokuLevel, TokuMode } from "./tokuLevels";

export interface GenerateTokuInput {
  mode: TokuMode;
  /** rewrite: 言い換えたい文 / research: 徳さんに考えを言わせたいお題・指示 */
  text: string;
  level: TokuLevel;
  /** お笑い（トレードジョーク）を入れる（指示モードのみ有効） */
  humor?: boolean;
  /** 却下して修正を求めた場合、その指示と直前の生成結果 */
  revision?: { previousText: string; instruction: string };
}

/** 参照元（Web検索をしないので、現在は常に空） */
export interface TokuSource {
  title: string;
  uri: string;
}

export interface TokuResult {
  text: string;
  sources: TokuSource[];
}

interface TokuResponse {
  ok: boolean;
  text?: string;
  sources?: TokuSource[];
  message?: string;
}

/**
 * syncServer の /gemini-toku-post に POST して、徳さん口調の投稿文を1件生成する。
 * syncServer が起動していない場合は GeminiBridgeUnreachable、
 * Gemini側・設定側のエラーは GeminiGenerationFailed を投げる。
 */
async function generate(input: GenerateTokuInput): Promise<TokuResult> {
  if (!CANDLE_SYNC_URL) throw new GeminiBridgeUnreachable();

  let res: Response;
  try {
    res = await fetch(`${CANDLE_SYNC_URL}/gemini-toku-post`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  } catch {
    throw new GeminiBridgeUnreachable();
  }

  const json = (await res.json().catch(() => null)) as TokuResponse | null;
  if (!json)
    throw new GeminiGenerationFailed("サーバーの応答を読めませんでした");
  if (!json.ok)
    throw new GeminiGenerationFailed(json.message ?? "生成できませんでした");
  if (!json.text)
    throw new GeminiGenerationFailed("投稿文を取得できませんでした");
  return { text: json.text, sources: json.sources ?? [] };
}

/** syncServer 経由で Gemini に徳さん口調の投稿文を生成させる useMutation */
export function useTokuPost() {
  return useMutation({
    mutationFn: (input: GenerateTokuInput) => generate(input),
  });
}
