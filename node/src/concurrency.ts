/**
 * Limited concurrency without external dependencies (a lightweight BullMQ alternative).
 * Results keep the same order as the input.
 */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  if (items.length === 0) {
    return results;
  }

  const concurrency = Math.max(1, Math.min(limit, items.length));
  let nextIndex = 0;

  async function run(): Promise<void> {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) {
        return;
      }
      results[index] = await worker(items[index], index);
    }
  }

  const runners: Promise<void>[] = [];
  for (let i = 0; i < concurrency; i++) {
    runners.push(run());
  }

  await Promise.all(runners);
  return results;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}