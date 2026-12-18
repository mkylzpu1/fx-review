import {
  RANDOM_HINT,
  TOKU_LEVEL_OPTIONS,
  type TokuLevelChoice,
} from "./tokuLevels";

/** 辛口レベル（1〜5）とランダムの選択 */
export function TokuLevelPicker({
  value,
  onChange,
  disabled,
  rewriteOnly,
}: {
  value: TokuLevelChoice;
  onChange: (v: TokuLevelChoice) => void;
  disabled?: boolean;
  /** 言い換えモード：レベルは言葉づかいの荒さだけに効く */
  rewriteOnly?: boolean;
}) {
  const hint =
    value === "random"
      ? RANDOM_HINT
      : TOKU_LEVEL_OPTIONS.find((o) => o.value === value)?.hint;
  const strong = value === 4 || value === 5 || value === "random";

  const cls = (active: boolean) =>
    `btn ${active ? "border-accent bg-accent/10 text-accent-link" : ""}`;

  return (
    <div className="space-y-1">
      <span className="block text-sm font-medium">辛口レベル</span>
      <div
        role="group"
        aria-label="辛口レベル"
        className="flex flex-wrap gap-2"
      >
        {TOKU_LEVEL_OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={value === o.value}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={cls(value === o.value)}
          >
            {o.value} {o.label}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={value === "random"}
          disabled={disabled}
          onClick={() => onChange("random")}
          className={cls(value === "random")}
        >
          🎲 ランダム
        </button>
      </div>
      {hint && <p className="text-xs text-ink-mute">{hint}</p>}
      {rewriteOnly && (
        <p className="text-xs text-ink-mute">
          言い換えでは、言葉づかいの荒さだけが変わります（内容は足しません）。
        </p>
      )}
      {strong && (
        <p className="text-xs text-amber-600 dark:text-amber-400">
          強い言葉が出ることがあります。投稿前に必ず内容を確認してください。
        </p>
      )}
    </div>
  );
}
