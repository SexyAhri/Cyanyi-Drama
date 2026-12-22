/** The shot list and the provider request must agree on rounding, padding and splits. */
export function videoRequestDurations(input: {
  durationSeconds?: number | null;
  maxDurationSeconds: number;
  minDurationSeconds?: number;
  durationOptions?: number[];
}) {
  const requested = normalizedDuration(input.durationSeconds);
  const maximum = Math.max(1, Math.floor(input.maxDurationSeconds));
  const count = Math.ceil(requested / maximum);
  const minimum = Math.min(maximum, input.minDurationSeconds ?? 1);
  const total = Math.max(requested, count * minimum);
  return balancedDurations(total, count, input.durationOptions);
}

function normalizedDuration(value?: number | null) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0)
    return 5;
  return Math.max(1, Math.round(value));
}

function balancedDurations(total: number, count: number, options?: number[]) {
  if (options?.length) {
    let remaining = total;
    return Array.from({ length: count }, (_, index) => {
      const seconds = options.find(t => t >= remaining / (count - index)) ?? options.at(-1)!;
      remaining -= seconds;
      return seconds;
    });
  }
  const base = Math.floor(total / count);
  const remainder = total % count;
  return Array.from(
    { length: count },
    (_, index) => base + (index < remainder ? 1 : 0),
  );
}
