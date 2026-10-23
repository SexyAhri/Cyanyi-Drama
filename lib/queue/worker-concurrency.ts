/** Queue versions share one per-process execution budget. */
export function createWorkerGate(limit: number) {
  const maximum = Number.isInteger(limit) && limit > 0 ? limit : 2;
  let active = 0;
  const waiting: Array<() => void> = [];
  return async function run<T>(operation: () => Promise<T>): Promise<T> {
    if (active >= maximum) await new Promise<void>(resolve => waiting.push(resolve));
    else active++;
    try { return await operation(); }
    finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}
