import { useSettings } from "@/features/settings/hooks/useSettingsApi";
import { useAllTrades } from "@/features/trades/hooks/useTradesApi";
import { fetchBounds } from "../blog/dateUtils";
import { CHALLENGE_START } from "./challengeConfig";
import { buildDayStats, isWithinChallenge, type DayStats } from "./dayStats";

export const DEFAULT_TIMEZONE = "Asia/Tokyo";

/**
 * 対象日の X投稿用データを作る。累計損益を出すため、CHALLENGE_START 〜 対象日の
 * 全トレードを取得する（ブログ用zipの31日上限は、ここでは適用しない）。
 */
export function useX100Day(date: string) {
  const settings = useSettings();
  const timeZone = settings.data?.timezone ?? DEFAULT_TIMEZONE;
  const withinChallenge = isWithinChallenge(date);
  const bounds = fetchBounds(
    withinChallenge ? CHALLENGE_START : date,
    withinChallenge ? date : date,
  );
  const trades = useAllTrades(bounds, {
    enabled: withinChallenge && !settings.isLoading,
  });
  const stats: DayStats | null =
    withinChallenge && trades.data
      ? buildDayStats(trades.data.items, date, timeZone)
      : null;

  return {
    timeZone,
    withinChallenge,
    stats,
    isLoading: settings.isLoading || (withinChallenge && trades.isLoading),
    isError: settings.isError || trades.isError,
    refetch: () => void trades.refetch(),
  };
}
