/** Ejecuta `task` con cada elemento, hasta `concurrency` a la vez. */
export async function runPool(items, concurrency, task) {
  let index = 0;
  const worker = async () => {
    while (index < items.length) {
      const item = items[index];
      index += 1;
      await task(item);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, worker),
  );
}
