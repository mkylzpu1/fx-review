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

/** Gemini指示書 + CSV をまとめたテキスト。このまま貼り付けて使う */
function buildClipboardText(
  stats: NonNullable<ReturnType<typeof useX100Day>["stats"]>,
): string {
  return buildPrompt(stats) + buildCsv(stats);
}

/** X投稿文（100日チャレンジ）: 対象日のトレードを、Geminiに貼るだけで投稿文にできる形にまとめる */
export function X100Panel() {
  const today = todayIn(DEFAULT_TIMEZONE);
  const [date, setDate] = useState(today);
  const { timeZone, withinChallenge, stats, isLoading, isError, refetch } =
    useX100Day(date);

  const hasTrades = !!stats && stats.tradeCount > 0;

  const copy = async () => {
    if (!stats) return;
    try {
      await navigator.clipboard.writeText(buildClipboardText(stats));
      toast.success("コピーしました。Geminiに貼り付けてください");
    } catch {
      toast.error(
        "コピーできませんでした。「CSVをダウンロード」を使うか、ブラウザの権限を確認してください。",
      );
    }
  };

  const downloadCsv = () => {
    if (!stats) return;
    downloadText(buildCsv(stats), csvFileName(stats), "text/csv");
  };

  return (
    <section className="card space-y-3" aria-label="X投稿文（100日チャレンジ）">
      <div>
        <h2 className="text-base font-bold">X投稿文（100日チャレンジ）</h2>
        <p className="mt-1 text-xs text-ink-mute">
          対象日のトレードを、Geminiに貼り付けるだけで投稿文にできる形（指示書＋CSV）にまとめます。実際の投稿・Gemini
          APIの呼び出しはこの画面では行いません。
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="block text-xs text-ink-mute">対象日</span>
          <input
            type="date"
            className="input"
            value={date}
            min={CHALLENGE_START}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <div role="group" aria-label="対象日のプリセット" className="flex gap-2">
          <button className="btn" onClick={() => setDate(today)}>
            今日
          </button>
          <button className="btn" onClick={() => setDate(addDays(today, -1))}>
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

      <div className="flex flex-wrap items-center gap-3">
        <button
          className="btn-primary"
          disabled={!withinChallenge || isLoading || isError || !hasTrades}
          onClick={() => void copy()}
        >
          コピー
        </button>
        <button
          className="btn"
          disabled={!withinChallenge || isLoading || isError || !hasTrades}
          onClick={downloadCsv}
        >
          CSVをダウンロード
        </button>
      </div>
    </section>
  );
}
