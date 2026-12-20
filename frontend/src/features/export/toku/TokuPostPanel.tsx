import { useState } from "react";
import { LoadingSpinner } from "@/components/common/LoadingSpinner";
import { CANDLE_SYNC_URL } from "@/features/settings/hooks/useCandleSync";
import { toast } from "@/stores/toastStore";
import {
  GeminiBridgeUnreachable,
  GeminiGenerationFailed,
} from "../x100/useGeminiX100";
import { X_BRIDGE_URL, XBridgeUnreachable, useXPost } from "../x100/useXBridge";
import { TokuLevelPicker } from "./TokuLevelPicker";
import {
  X_MAX_WEIGHTED_LENGTH,
  levelLabel,
  resolveLevel,
  weightedLength,
  type TokuLevel,
  type TokuLevelChoice,
  type TokuMode,
} from "./tokuLevels";
import { useTokuPost, type TokuSource } from "./useTokuPost";

const MAX_INPUT_CHARS = 1000;

// 生成〜承認〜投稿の画面フロー
type Flow =
  | { stage: "idle" }
  | { stage: "generating" }
  | { stage: "approval"; level: TokuLevel; sources: TokuSource[] }
  | { stage: "revising"; level: TokuLevel; sources: TokuSource[] }
  | { stage: "posting" }
  | { stage: "posted" };

/**
 * 徳さん口調でX投稿（自由入力）。
 * 書いた文を徳さんの口調に言い換える／「指示」にチェックすると、お題に対する徳さん（Gemini）の考えを投稿文にする。
 * ハッシュタグは内容に合わせて生成。辛口レベルは1〜5かランダム。承認後に Hammerspoon 経由で X に投稿する。
 */
export function TokuPostPanel() {
  const [input, setInput] = useState("");
  const [asInstruction, setAsInstruction] = useState(false);
  const [humor, setHumor] = useState(false);
  const [levelChoice, setLevelChoice] = useState<TokuLevelChoice>(3);
  const [flow, setFlow] = useState<Flow>({ stage: "idle" });
  const [draft, setDraft] = useState("");
  const [revisionInstruction, setRevisionInstruction] = useState("");

  const toku = useTokuPost();
  const xpost = useXPost();

  const mode: TokuMode = asInstruction ? "research" : "rewrite";
  const syncAvailable = !!CANDLE_SYNC_URL;
  const bridgeAvailable = !!X_BRIDGE_URL;
  const busy = flow.stage !== "idle" && flow.stage !== "posted";
  const length = weightedLength(draft);
  const overLimit = length > X_MAX_WEIGHTED_LENGTH;

  // 1. 投稿文を生成（初回・再生成・修正指示つき）
  const generate = async (opts?: { level: TokuLevel; instruction: string }) => {
    const level = opts?.level ?? resolveLevel(levelChoice);
    setFlow({ stage: "generating" });
    try {
      const result = await toku.mutateAsync({
        mode,
        text: input.trim(),
        level,
        humor: asInstruction && humor,
        revision: opts
          ? { previousText: draft, instruction: opts.instruction }
          : undefined,
      });
      setDraft(result.text);
      setRevisionInstruction("");
      setFlow({ stage: "approval", level, sources: result.sources });
    } catch (e) {
      setFlow({ stage: "idle" });
      if (e instanceof GeminiBridgeUnreachable) {
        toast.error(
          "syncServer に接続できませんでした。「make dev」でサーバーを起動しているか確認してください。",
        );
      } else if (e instanceof GeminiGenerationFailed) {
        toast.error(e.message);
      } else {
        toast.error("生成できませんでした。しばらく待ってから試してください。");
      }
    }
  };

  // 2. 承認 → X に投稿（承認した時点の、編集後の文をそのまま投稿する）
  const approve = async (level: TokuLevel, sources: TokuSource[]) => {
    setFlow({ stage: "posting" });
    try {
      await xpost.mutateAsync(draft);
      setFlow({ stage: "posted" });
      toast.success("Xへの投稿が完了しました！");
    } catch (e) {
      setFlow({ stage: "approval", level, sources });
      if (e instanceof XBridgeUnreachable) {
        toast.error(
          "Hammerspoon（x_post.lua）に接続できませんでした。Mac で Hammerspoon が起動しているか確認してください。",
        );
      } else {
        toast.error(`投稿に失敗しました: ${(e as Error).message}`);
      }
    }
  };

  const reset = () => {
    setFlow({ stage: "idle" });
    setDraft("");
    setRevisionInstruction("");
  };

  const canGenerate = !!input.trim() && syncAvailable;
  const reviewing = flow.stage === "approval" || flow.stage === "revising";

  return (
    <section className="card space-y-3" aria-label="徳さん口調でX投稿">
      <div>
        <h2 className="text-base font-bold">徳さん口調でX投稿（自由入力）</h2>
        <p className="mt-1 text-xs text-ink-mute">
          書いた内容を徳さんの口調に変換します。ハッシュタグも内容に合わせて作ります。承認後に
          Hammerspoon 経由で X に投稿します。
        </p>
      </div>

      {!syncAvailable && (
        <p role="alert" className="text-xs text-amber-600 dark:text-amber-400">
          syncServer が設定されていません。<code>make dev</code>{" "}
          でサーバーを起動してください（GEMINI_API_KEY も必要）。
        </p>
      )}
      {!bridgeAvailable && (
        <p role="alert" className="text-xs text-amber-600 dark:text-amber-400">
          Hammerspoon ブリッジが設定されていません。Mac で
          Hammerspoon（x_post.lua）を起動してください。
        </p>
      )}

      {/* 入力 */}
      <div className="space-y-2">
        <label className="block text-sm font-medium" htmlFor="toku-input">
          {asInstruction
            ? "徳さんに考えを言わせたいこと（指示）"
            : "投稿したい内容"}
        </label>
        <textarea
          id="toku-input"
          className="input block w-full py-2"
          rows={4}
          maxLength={MAX_INPUT_CHARS}
          disabled={busy}
          placeholder={
            asInstruction
              ? "例: 今の日本の政府に物申して"
              : "例: 今日は損切りできずに含み損を抱えたまま寝てしまった"
          }
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <label className="flex min-h-touch cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            className="mt-1"
            checked={asInstruction}
            disabled={busy}
            onChange={() => setAsInstruction((v) => !v)}
          />
          <span>
            <span className="block text-sm font-bold">
              指示として扱う（徳さんの考えを投稿）
            </span>
            <span className="block text-xs text-ink-mute">
              ONにすると、言い換えではなく、入力を「お題・指示」として、徳さん（Gemini）自身の考えを投稿文にします。Web検索はしないので、最新の事実は含まれません。
            </span>
          </span>
        </label>
        <label
          className={`flex min-h-touch items-start gap-3 ${asInstruction ? "cursor-pointer" : "opacity-50"}`}
        >
          <input
            type="checkbox"
            className="mt-1"
            checked={asInstruction && humor}
            disabled={busy || !asInstruction}
            onChange={() => setHumor((v) => !v)}
          />
          <span>
            <span className="block text-sm font-bold">
              お笑いを入れる（トレードジョーク）
            </span>
            <span className="block text-xs text-ink-mute">
              「おにぎりロングした」のような、FX用語を日常にかぶせたジョークを入れます。上のチェックをONにしたときだけ使えます。
            </span>
          </span>
        </label>
      </div>

      <TokuLevelPicker
        value={levelChoice}
        onChange={setLevelChoice}
        disabled={busy}
        rewriteOnly={!asInstruction}
      />

      {flow.stage === "idle" || flow.stage === "posted" ? (
        <div className="flex flex-wrap items-center gap-3">
          <button
            className="btn-primary"
            disabled={!canGenerate}
            onClick={() => void generate()}
          >
            {asInstruction ? "徳さんの考えを投稿文にする" : "徳さん口調にする"}
          </button>
        </div>
      ) : null}

      {flow.stage === "generating" && (
        <div className="flex items-center gap-2 text-sm text-ink-mute">
          <LoadingSpinner fullScreen={false} />
          <span>
            {asInstruction
              ? "徳さんが考えて、投稿文を作っています…"
              : "徳さんの口調で投稿文を作っています…"}
          </span>
        </div>
      )}

      {/* 承認 or 却下（本文は編集できる） */}
      {reviewing && (
        <div className="space-y-3">
          <div className="rounded-card border border-border bg-surface-sub p-3">
            <p className="mb-1 text-xs font-medium text-ink-mute">
              生成された投稿文（辛口レベル: {levelLabel(flow.level)}）
              ・直接編集できます
            </p>
            <textarea
              aria-label="生成された投稿文"
              className="input block w-full py-2 font-sans leading-relaxed"
              rows={6}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <p
              className={`num mt-1 text-xs ${overLimit ? "text-loss" : "text-ink-mute"}`}
            >
              全角換算 {Math.ceil(length / 2)} / {X_MAX_WEIGHTED_LENGTH / 2}字
              {overLimit && "（超過しています。短くしてください）"}
            </p>
          </div>

          {flow.sources.length > 0 && (
            <div className="text-xs text-ink-mute">
              <p className="font-medium">
                調べた参照元（内容を確かめてから投稿してください）
              </p>
              <ul className="mt-1 list-inside list-disc space-y-0.5">
                {flow.sources.map((s) => (
                  <li key={s.uri}>
                    <a
                      href={s.uri}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="text-accent-link underline"
                    >
                      {s.title}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {flow.stage === "revising" && (
            <div className="space-y-2">
              <label className="text-sm font-medium">
                修正指示
                <textarea
                  className="input mt-1 block w-full py-2"
                  rows={3}
                  maxLength={MAX_INPUT_CHARS}
                  placeholder="例: もっと短く / ハッシュタグを変えて"
                  value={revisionInstruction}
                  onChange={(e) => setRevisionInstruction(e.target.value)}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  className="btn-primary"
                  disabled={!revisionInstruction.trim() || !draft.trim()}
                  onClick={() =>
                    void generate({
                      level: flow.level,
                      instruction: revisionInstruction.trim(),
                    })
                  }
                >
                  この指示で再生成
                </button>
                <button
                  className="btn"
                  onClick={() =>
                    setFlow({
                      stage: "approval",
                      level: flow.level,
                      sources: flow.sources,
                    })
                  }
                >
                  キャンセル
                </button>
              </div>
            </div>
          )}

          {flow.stage === "approval" && (
            <div className="flex flex-wrap items-center gap-3">
              <button
                className="btn-primary"
                disabled={!bridgeAvailable || overLimit || !draft.trim()}
                title={
                  !bridgeAvailable
                    ? "Hammerspoon（x_post.lua）が起動していません"
                    : undefined
                }
                onClick={() => void approve(flow.level, flow.sources)}
              >
                承認してXに投稿
              </button>
              <button
                className="btn"
                onClick={() =>
                  setFlow({
                    stage: "revising",
                    level: flow.level,
                    sources: flow.sources,
                  })
                }
              >
                却下・修正依頼
              </button>
              <button
                className="btn"
                disabled={!syncAvailable}
                onClick={() => void generate()}
              >
                再生成
              </button>
              <button className="btn" onClick={reset}>
                最初からやり直す
              </button>
            </div>
          )}
        </div>
      )}

      {flow.stage === "posting" && (
        <div className="space-y-3">
          <pre className="whitespace-pre-wrap rounded-card border border-border bg-surface-sub p-3 font-sans text-sm leading-relaxed">
            {draft}
          </pre>
          <div className="flex items-center gap-2 text-sm text-ink-mute">
            <LoadingSpinner fullScreen={false} />
            <span>
              Hammerspoon 経由で X に投稿しています…（Chromeが自動操作されます）
            </span>
          </div>
        </div>
      )}

      {flow.stage === "posted" && (
        <div className="space-y-3">
          <p role="status" className="text-sm font-medium text-profit">
            ✅ X への投稿が完了しました！
          </p>
          <button className="btn" onClick={reset}>
            続けて別の投稿を作る
          </button>
        </div>
      )}
    </section>
  );
}
