export const DEFAULT_EPISODE_TARGET_SECONDS = 120;
export const MIN_EPISODE_TARGET_SECONDS = 60;
export const MAX_EPISODE_DURATION_SECONDS = 180;

export function isEpisodeTargetDurationSeconds(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MIN_EPISODE_TARGET_SECONDS &&
    value <= MAX_EPISODE_DURATION_SECONDS
  );
}
