/**
 * トレード画面の「ローソク足を更新」ボタンを受ける、手元専用の小さなHTTPサーバー。
 * アプリ本体（Lambda相当のコンテナ）は手元のMT5のCSVを読めないため、Macで直接動かす。
 *
 * 守りは3つ: 127.0.0.1 にだけ待ち受ける / 許可したオリジン（ローカルの画面）からだけ受ける /
 * JSON 以外は拒否する（別サイトの画面からの勝手な呼び出しを防ぐ）。同時には1回しか動かさない。
 */
import http from "node:http";
import {
  ShareNotConfigured,
  ShareUploadFailed,
  type PublishResult,
} from "../src/services/share/kvPublisher";
import {
  GeminiNotConfigured,
  GeminiRequestFailed,
  type GenerateX100PostInput,
} from "../src/services/gemini/geminiX100";
import {
  parseTokuPostBody,
  type GenerateTokuPostInput,
  type TokuPostResult,
} from "../src/services/gemini/tokuPost";
import type { SyncSummary } from "./syncRunner";

export const ALLOWED_ORIGINS = new Set([
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);

const MAX_BODY_BYTES = 1024;
/** 評価用HTML（数百KB）を受けるための上限 */
const MAX_SHARE_BODY_BYTES = 9 * 1024 * 1024;
/** 指示書＋CSV（長くても数十KB程度）を受けるための上限 */
const MAX_GEMINI_BODY_BYTES = 256 * 1024;

/** days を指定すると直近N日分、tradeId を指定するとそのトレードの時間帯分、どちらも無ければ全トレードの時間帯分 */
export type RunSync = (opts: {
  days: number | null;
  tradeId: string | null;
}) => Promise<SyncSummary>;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 評価用HTMLを公開して、見せるURLを返す（設定が無いときは ShareNotConfigured を投げる） */
export type PublishShare = (html: string) => Promise<PublishResult>;

/** 100日チャレンジのX投稿文をGeminiに生成させる（設定が無いときは GeminiNotConfigured を投げる） */
export type GenerateX100Post = (input: GenerateX100PostInput) => Promise<string>;

/** 徳さん口調のX投稿文（言い換え／調べて投稿）をGeminiに生成させる（設定が無いときは GeminiNotConfigured を投げる） */
export type GenerateTokuPost = (
  input: GenerateTokuPostInput,
) => Promise<TokuPostResult>;

function readBody(
  req: http.IncomingMessage,
  maxBytes: number = MAX_BODY_BYTES,
): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error("too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

export function createSyncServer(
  run: RunSync,
  publish?: PublishShare,
  generateX100Post?: GenerateX100Post,
  generateTokuPost?: GenerateTokuPost,
): http.Server {
  let running = false;

  return http.createServer(async (req, res) => {
    const origin = req.headers.origin ?? "";
    const allowed = ALLOWED_ORIGINS.has(origin);
    const send = (status: number, body: unknown) => {
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        ...(allowed
          ? {
              "Access-Control-Allow-Origin": origin,
              "Access-Control-Allow-Methods": "POST, OPTIONS",
              "Access-Control-Allow-Headers": "Content-Type",
              Vary: "Origin",
            }
          : {}),
      });
      res.end(JSON.stringify(body));
    };

    if (
      req.url !== "/sync" &&
      req.url !== "/share" &&
      req.url !== "/gemini-x100" &&
      req.url !== "/gemini-toku-post"
    )
      return send(404, { ok: false, message: "not found" });
    if (!allowed) return send(403, { ok: false, message: "forbidden origin" });
    if (req.method === "OPTIONS") return send(204, {});
    if (req.method !== "POST")
      return send(405, { ok: false, message: "method not allowed" });
    if (!(req.headers["content-type"] ?? "").startsWith("application/json"))
      return send(415, { ok: false, message: "json only" });

    // 評価用HTMLの公開（同期とは別の処理。同時に動いてもよい）
    if (req.url === "/share") {
      let html: unknown;
      try {
        const text = await readBody(req, MAX_SHARE_BODY_BYTES);
        html = (JSON.parse(text) as { html?: unknown }).html;
      } catch {
        return send(400, {
          ok: false,
          message: "リクエストを読めませんでした",
        });
      }
      if (typeof html !== "string" || !html)
        return send(400, { ok: false, message: "html がありません" });
      if (!publish)
        return send(503, {
          ok: false,
          message:
            "公開の設定がまだです。backend/.env.local に CF_ACCOUNT_ID・CF_KV_NAMESPACE_ID・CF_API_TOKEN・SHARE_BASE_URL を書いて、サーバーを再起動してください",
        });
      try {
        send(200, { ok: true, ...(await publish(html)) });
      } catch (e) {
        send(e instanceof ShareNotConfigured ? 503 : 502, {
          ok: false,
          message:
            e instanceof ShareUploadFailed || e instanceof ShareNotConfigured
              ? e.message
              : "公開できませんでした",
        });
      }
      return;
    }

    // 100日チャレンジのX投稿文生成（Gemini）。同期とは別の処理。同時に動いてもよい
    if (req.url === "/gemini-x100") {
      let parsed: { promptAndCsv?: unknown; revision?: unknown };
      try {
        const text = await readBody(req, MAX_GEMINI_BODY_BYTES);
        parsed = JSON.parse(text) as typeof parsed;
      } catch {
        return send(400, {
          ok: false,
          message: "リクエストを読めませんでした",
        });
      }
      if (typeof parsed.promptAndCsv !== "string" || !parsed.promptAndCsv)
        return send(400, { ok: false, message: "promptAndCsv がありません" });
      let revision: GenerateX100PostInput["revision"];
      if (parsed.revision !== undefined) {
        const r = parsed.revision as {
          previousText?: unknown;
          instruction?: unknown;
        };
        if (
          typeof r.previousText !== "string" ||
          !r.previousText ||
          typeof r.instruction !== "string" ||
          !r.instruction
        )
          return send(400, {
            ok: false,
            message: "revision には previousText と instruction が必要です",
          });
        revision = { previousText: r.previousText, instruction: r.instruction };
      }
      if (!generateX100Post)
        return send(503, {
          ok: false,
          message:
            "Geminiの設定がまだです。backend/.env.local に GEMINI_API_KEY を書いて、サーバーを再起動してください",
        });
      try {
        const text = await generateX100Post({
          promptAndCsv: parsed.promptAndCsv,
          revision,
        });
        send(200, { ok: true, text });
      } catch (e) {
        send(e instanceof GeminiNotConfigured ? 503 : 502, {
          ok: false,
          message:
            e instanceof GeminiRequestFailed || e instanceof GeminiNotConfigured
              ? e.message
              : "生成できませんでした",
        });
      }
      return;
    }

    // 徳さん口調のX投稿文（言い換え／調べて投稿）。同期とは別の処理。同時に動いてもよい
    if (req.url === "/gemini-toku-post") {
      let parsedBody: ReturnType<typeof parseTokuPostBody>;
      try {
        const text = await readBody(req, MAX_GEMINI_BODY_BYTES);
        parsedBody = parseTokuPostBody(JSON.parse(text));
      } catch {
        return send(400, {
          ok: false,
          message: "リクエストを読めませんでした",
        });
      }
      if (!parsedBody.ok)
        return send(400, { ok: false, message: parsedBody.message });
      if (!generateTokuPost)
        return send(503, {
          ok: false,
          message:
            "Geminiの設定がまだです。backend/.env.local に GEMINI_API_KEY を書いて、サーバーを再起動してください",
        });
      try {
        const result = await generateTokuPost(parsedBody.input);
        send(200, { ok: true, text: result.text, sources: result.sources });
      } catch (e) {
        send(e instanceof GeminiNotConfigured ? 503 : 502, {
          ok: false,
          message:
            e instanceof GeminiRequestFailed || e instanceof GeminiNotConfigured
              ? e.message
              : "生成できませんでした",
        });
      }
      return;
    }

    if (running)
      return send(409, {
        ok: false,
        message: "更新中です。終わるまで待ってください",
      });

    let days: number | null = null;
    let tradeId: string | null = null;
    try {
      const text = await readBody(req);
      if (text.trim()) {
        const parsed = JSON.parse(text) as {
          days?: unknown;
          tradeId?: unknown;
        };
        if (parsed.tradeId !== undefined) {
          if (
            typeof parsed.tradeId !== "string" ||
            !UUID_RE.test(parsed.tradeId)
          )
            return send(400, { ok: false, message: "tradeId が不正です" });
          tradeId = parsed.tradeId;
        }
        if (parsed.days !== undefined) {
          const n = Number(parsed.days);
          if (!Number.isInteger(n) || n < 1 || n > 366)
            return send(400, { ok: false, message: "days は1〜366の整数です" });
          days = n;
        }
      }
    } catch {
      return send(400, { ok: false, message: "リクエストを読めませんでした" });
    }

    running = true;
    try {
      const summary = await run({ days, tradeId });
      send(200, { ok: true, ...summary });
    } catch (e) {
      send(500, {
        ok: false,
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      running = false;
    }
  });
}
