/**
 * Windows reports a file that another process is deleting, renaming, or scanning
 * as EPERM/EACCES/EBUSY rather than "exists". Those states clear by themselves,
 * so they are contention, not failure. Elsewhere the same codes are real
 * permission errors and must surface at once.
 */
export function isTransientFileContention(
  err: unknown,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return platform === "win32" && (code === "EPERM" || code === "EACCES" || code === "EBUSY");
}

/** Retry a short file operation while the platform reports transient contention. */
export async function retryFileContention<T>(
  operation: () => Promise<T>,
  { waitMs = 2_000, platform = process.platform }: { waitMs?: number; platform?: NodeJS.Platform } = {},
): Promise<T> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      return await operation();
    } catch (err) {
      if (!isTransientFileContention(err, platform) || Date.now() >= deadline) throw err;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}
