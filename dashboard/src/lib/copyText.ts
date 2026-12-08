// dashboard/src/lib/copyText.ts
// Plan 24-28 Task 8 (AUD-DASH-023, 24-REVIEW.md IN-44, the copy-state part): a clipboard write is awaited, and
// "copied" is reported only when it succeeded. The browser's writeText rejects when it refuses the write (no
// permission, the page not focused, an insecure context); a missing clipboard is a failure too. Pure.

export type CopyResult = 'copied' | 'failed';

export async function copyText(write: ((text: string) => Promise<void>) | undefined, text: string): Promise<CopyResult> {
  if (!write) return 'failed';
  try {
    await write(text);
    return 'copied';
  } catch {
    return 'failed';
  }
}
