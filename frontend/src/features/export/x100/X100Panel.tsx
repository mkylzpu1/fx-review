import { useState } from "react";
import { ErrorAlert } from "@/components/common/ErrorAlert";
import { LoadingSpinner } from "@/components/common/LoadingSpinner";
import { toast } from "@/stores/toastStore";
import { downloadText } from "../utils/download";
import { CHALLENGE_START, CHALLENGE_TOTAL_DAYS } from "./challengeConfig";
import { buildCsv, csvFileName } from "./buildCsv";
import { buildPrompt } from "./buildPrompt";
import { useX100Day, DEFAULT_TIMEZONE } from "./useX100Trades";
import { addDays, todayIn } from "../blog/dateUtils";
import {
  useGeminiX100,
  GeminiBridgeUnreachable,
  GeminiGenerationFailed,
} from "./useGeminiX100";
import { useXPost, XBridgeUnreachable, X_BRIDGE_URL } from "./useXBridge";
import { CANDLE_SYNC_URL } from "@/features/settings/hooks/useCandleSync";

/** Gemini指示書 + CSV をまとめたテキスト */
function buildPromptAndCsv(
  stats: NonNullable<ReturnType<typeof useX100Day>["stats"]>,
): string {
  return buildPrompt(stats) + buildCsv(stats);
}

// 生成〜承認〜投稿の画面フロー
type PostFlow =
  | { stage: "idle" }
  | { stage: "generating" }
  | { stage: "approval"; generatedText: string }
  | { stage: "revising"; generatedText: string; instruction: string }
  | { stage: "posting"; approvedText: string }
  | { stage: "posted" };

/** X投稿文（100日チャレンジ）: Gemini で生成し、承認後に Hammerspoon 経由で X に投稿する */
export function X100Panel() {
  const today = todayIn(DEFAULT_TIMEZONE);
  const [date, setDate] = useState(today);
  const { timeZone, withinChallenge, stats, isLoading, isError, refetch } =
    useX100Day(date);

  const [flow, setFlow] = useState<PostFlow>({ stage: "idle" });
  const [revisionInstruction, setRevisionInstruction] = useState("");

  const gemini = useGeminiX100();
  const xpost = useXPost();

  const hasTrades = !!stats && stats.tradeCount > 0;
  const syncAvailable = !!CANDLE_SYNC_URL;
  const bridgeAvailable = !!X_BRIDGE_URL;

  // 日付が変わったらフローをリセット
  const handleDateChange = (newDate: string) => {
    setDate(newDate);
    setFlow({ stage: "idle" });
    setRevisionInstruction("");
  };

  // 1. 投稿文を生成（初回 or 再生成）
  const generate = async (revision?: { previousText: string; instruction: string }) => {
    if (!stats) return;
    setFlow({ stage: "generating" });
    try {
      const text = await gemini.mutateAsync({
        promptAndCsv: buildPromptAndCsv(stats),
        revision,
      });
      setFlow({ stage: "approval", generatedText: text });
      setRevisionInstruction("");
    } catch (e) {
      setFlow({ stage: "idle" });
      if (e instanceof GeminiBridgeUnreachable) {
        toast.error(
          "syncServer に接続できませんでした。「make dev」でサーバーを起動しているか確認してください。",
        );
      } else if (e instanceof GeminiGenerationFailed) {
        toast.error((e as Error).message);
      } else {
        toast.error("生成できませんでした。しばらく待ってから試してください。");
      }
    }
  };

  // 2. 承認 → X に投稿
  const approve = async (text: string) => {
    setFlow({ stage: "posting", approvedText: text });
    try {
      await xpost.mutateAsync(text);
      setFlow({ stage: "posted" });
      toast.success("Xへの投稿が完了しました！");
    } catch (e) {
      setFlow({ stage: "approval", generatedText: text });
      if (e instanceof XBridgeUnreachable) {
        toast.error(
          "Hammerspoon（x_post.lua）に接続できませんでした。Mac で Hammerspoon が起動しているか確認してください。",
        );
      } else {
        toast.error(`投稿に失敗しました: ${(e as Error).message}`);
      }
    }
  };

  // 3. 却下 → 修正指示付きで再生成
  const reject = (generatedText: string) => {
    setFlow({ stage: "revising", generatedText, instruction: "" });
  };

  const submitRevision = async (generatedText: string) => {
    if (!revisionInstruction.trim()) return;
    await generate({ previousText: generatedText, instruction: revisionInstruction });
  };

  const downloadCsv = () => {
    if (!stats) return;
    downloadText(buildCsv(stats), csvFileName(stats), "text/csv");
  };

  const resetFlow = () => {
    setFlow({ stage: "idle" });
    setRevisionInstruction("");
  };

  return (
    <section className="card space-y-3" aria-label="X投稿文（100日チャレンジ）">
      <div>
        <h2 className="text-base font-bold">X投稿文（100日チャレンジ）</h2>
        <p className="mt-1 text-xs text-ink-mute">
          Gemini に投稿文を生成させ、承認後に Hammerspoon 経由で X に自動投稿します。
        </p>
      </div>

      {/* 環境の警告 */}
      {!syncAvailable && (
        <p role="alert" className="text-xs text-amber-600 dark:text-amber-400">
          syncServer が設定されていません。<code>make dev</code> でサーバーを起動してください（GEMINI_API_KEY も必要）。
        </p>
      )}
      {!bridgeAvailable && (
        <p role="alert" className="text-xs text-amber-600 dark:text-amber-400">
          Hammerspoon ブリッジが設定されていません。Mac で Hammerspoon（x_post.lua）を起動してください。
        </p>
      )}

      {/* 日付選択 */}
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="block text-xs text-ink-mute">対象日</span>
          <input
            type="date"
            className="input"
            value={date}
            min={CHALLENGE_START}
            onChange={(e) => handleDateChange(e.target.value)}
            disabled={flow.stage !== "idle" && flow.stage !== "posted"}
          />
        </label>
        <div role="group" aria-label="対象日のプリセット" className="flex gap-2">
          <button className="btn" onClick={() => handleDateChange(today)}>
            今日
          </button>
          <button className="btn" onClick={() => handleDateChange(addDays(today, -1))}>
            昨日
          </button>
        </div>
      </div>

      {!withinChallenge && (
        <p role="alert" className="text-sm text-loss">
          {CHALLENGE_START}（Day 1）より前の日付は選べません。
        </p>
      )}

      {withinChallenge && isLoading && <LoadingSpinner fullScreen={false} />}
      {withinChallenge && isError && <ErrorAlert onRetry={refetch} />}

      {/* トレードサマリー */}
      {withinChallenge && stats && !isLoading && !isError && (
        <div className="space-y-2 text-sm">
          <p className="num font-bold">
            Day{stats.dayNumber}/{CHALLENGE_TOTAL_DAYS}
            <span className="ml-2 text-xs font-normal text-ink-mute">
              {timeZone}
            </span>
          </p>
          {!hasTrades ? (
            <p className="text-ink-sub">この日はトレードがありません。</p>
          ) : (
            <>
              <ul>
                {stats.trades.map((t) => (
                  <li key={t.id} className="num">
                    {t.pair} {t.side === "buy" ? "買い" : "売り"}{" "}
                    {t.pips !== null ? `${t.pips}pips` : "未決済"}{" "}
                    {t.pnlJpy !== null ? `${t.pnlJpy}円` : ""}
                  </li>
                ))}
              </ul>
              <p className="num text-xs text-ink-mute">
                当日損益: {stats.dailyPnlJpy}円 / 累計損益:{" "}
                {stats.cumulativePnlJpy}円
              </p>
            </>
          )}
        </div>
      )}

      {/* ── フロー別 UI ── */}

      {/* idle: 生成ボタン */}
      {flow.stage === "idle" && (
        <div className="flex flex-wrap items-center gap-3">
          <button
            className="btn-primary"
            disabled={!withinChallenge || isLoading || isError || !hasTrades || !syncAvailable}
            onClick={() => void generate()}
          >
            投稿文を生成
          </button>
          <button
            className="btn"
            disabled={!withinChallenge || isLoading || isError || !hasTrades}
            onClick={downloadCsv}
          >
            CSVをダウンロード
          </button>
        </div>
      )}

      {/* generating: Gemini 呼び出し中 */}
      {flow.stage === "generating" && (
        <div className="flex items-center gap-2 text-sm text-ink-mute">
          <LoadingSpinner fullScreen={false} />
          <span>Gemini で投稿文を生成しています…</span>
        </div>
      )}

      {/* approval: 承認 or 却下 */}
      {(flow.stage === "approval" || flow.stage === "revising") && (
        <div className="space-y-3">
          <div className="rounded-card border border-border bg-surface-sub p-3">
            <p className="mb-1 text-xs font-medium text-ink-mute">生成された投稿文</p>
            <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed">
              {flow.generatedText}
            </pre>
          </div>

          {/* 却下して修正指示を入力中 */}
          {flow.stage === "revising" && (
            <div className="space-y-2">
              <label className="text-sm font-medium">
                修正指示
                <textarea
                  className="input mt-1 block w-full"
                  rows={3}
                  placeholder="例: もっと簡潔にしてください / トーンを明るくしてください"
                  value={revisionInstruction}
                  onChange={(e) => setRevisionInstruction(e.target.value)}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  className="btn-primary"
                  disabled={!revisionInstruction.trim()}
                  onClick={() => void submitRevision(flow.generatedText)}
                >
                  この指示で再生成
                </button>
                <button
                  className="btn"
                  onClick={() =>
                    setFlow({ stage: "approval", generatedText: flow.generatedText })
                  }
                >
                  キャンセル
                </button>
              </div>
            </div>
          )}

          {/* 承認・却下ボタン（approvalステージ） */}
          {flow.stage === "approval" && (
            <div className="flex flex-wrap items-center gap-3">
              <button
                className="btn-primary"
                disabled={!bridgeAvailable}
                onClick={() => void approve(flow.generatedText)}
                title={!bridgeAvailable ? "Hammerspoon（x_post.lua）が起動していません" : undefined}
              >
                承認してXに投稿
              </button>
              <button className="btn" onClick={() => reject(flow.generatedText)}>
                却下・修正依頼
              </button>
              <button
                className="btn"
                onClick={() => void generate()}
                disabled={!syncAvailable}
              >
                再生成
              </button>
              <button className="btn" onClick={resetFlow}>
                最初からやり直す
              </button>
            </div>
          )}
        </div>
      )}

      {/* posting: Hammerspoon 経由で投稿中 */}
      {flow.stage === "posting" && (
        <div className="space-y-3">
          <div className="rounded-card border border-border bg-surface-sub p-3">
            <p className="mb-1 text-xs font-medium text-ink-mute">投稿中の文章</p>
            <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed">
              {flow.approvedText}
            </pre>
          </div>
          <div className="flex items-center gap-2 text-sm text-ink-mute">
            <LoadingSpinner fullScreen={false} />
            <span>Hammerspoon 経由で X に投稿しています…（Chromeが自動操作されます）</span>
          </div>
        </div>
      )}

      {/* posted: 完了 */}
      {flow.stage === "posted" && (
        <div className="space-y-3">
          <p role="status" className="text-sm font-medium text-profit">
            ✅ X への投稿が完了しました！
          </p>
          <button className="btn" onClick={resetFlow}>
            別の日を投稿する
          </button>
        </div>
      )}
    </section>
  );
}
