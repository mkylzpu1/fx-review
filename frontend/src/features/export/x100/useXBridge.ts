/**
 * Hammerspoon の x_post.lua（ローカル HTTP ブリッジ）を通じて、
 * Chrome を自動操作して X に投稿する。
 *
 * 設計は useRakutenBridge.ts と同じ:
 *   POST /x-post       -> { ok, jobId }  （ジョブ登録のみ、即座に返る）
 *   GET  /x-post/status?job=... -> { ok, status: "running"|"done"|"error", message? }
 *
 * ポート: hammerspoon/x_post.lua の CONFIG.bridgePort (17392)
 * 環境変数: VITE_X_BRIDGE_URL（未設定時は開発環境のみ 127.0.0.1:17392 を使う）
 */

import { useMutation } from "@tanstack/react-query";

export const X_BRIDGE_URL: string =
  import.meta.env.VITE_X_BRIDGE_URL ??
  (import.meta.env.DEV ? "http://127.0.0.1:17392" : "");

/** Hammerspoon が起動していない・接続できないときのエラー */
export class XBridgeUnreachable extends Error {}

/** 投稿に失敗したときのエラー（UI変更・セッション切れ等） */
export class XPostFailed extends Error {}

interface StartResponse {
  ok: boolean;
  jobId?: string;
  message?: string;
}

type StatusResponse =
  | { ok: true; status: "running" }
  | { ok: true; status: "done" }
  | { ok: true; status: "error"; message: string }
  | { ok: false; message?: string };

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${X_BRIDGE_URL}${path}`, init);
  } catch {
    throw new XBridgeUnreachable();
  }
  const json = (await res.json().catch(() => null)) as T | null;
  if (!json) throw new XPostFailed("応答を読めませんでした");
  return json;
}

const POLL_INTERVAL_MS = 700;
const POLL_TIMEOUT_MS = 60_000; // 60秒（ブラウザ操作があるため長めに）

/**
 * Hammerspoon の x_post ブリッジに投稿を依頼し、完了まで待つ。
 * ブリッジに届かない場合は XBridgeUnreachable、投稿失敗は XPostFailed を投げる。
 */
async function postToX(text: string): Promise<void> {
  if (!X_BRIDGE_URL) {
    throw new XBridgeUnreachable();
  }

  const start = await requestJson<StartResponse>("/x-post", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!start.ok || !start.jobId) {
    throw new XPostFailed(start.message ?? "投稿を開始できませんでした");
  }

  const jobId = start.jobId;
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  for (;;) {
    await sleep(POLL_INTERVAL_MS);
    if (Date.now() > deadline) {
      throw new XPostFailed("時間内に投稿が完了しませんでした。Xの画面を確認してください");
    }
    const status = await requestJson<StatusResponse>(
      `/x-post/status?job=${encodeURIComponent(jobId)}`,
    );
    if (!status.ok) {
      throw new XPostFailed(status.message ?? "状態を確認できませんでした");
    }
    if (status.status === "running") continue;
    if (status.status === "error") {
      throw new XPostFailed(status.message);
    }
    // done
    return;
  }
}

/** Hammerspoon ブリッジ経由で X に投稿する useMutation */
export function useXPost() {
  return useMutation({
    mutationFn: (text: string) => postToX(text),
  });
}
