/** The counters of one many-files run, its progress line and its final report. */
export class Tally {
  seen = 0;
  done = 0;
  sent = 0;
  ok = 0;
  failed = 0;
  skippedExisting = 0;
  wouldSend = 0;
  bytesBefore = 0;
  bytesAfter = 0;
  readonly #started = Date.now();
  readonly #failures = new Map<string, { count: number; paths: string[] }>();

  /** Counts a failed file and keeps the first ten paths of each error code. */
  fail(code: string, filePath: string): void {
    this.failed += 1;
    const group = this.#failures.get(code) ?? { count: 0, paths: [] };
    group.count += 1;
    if (group.paths.length < 10) group.paths.push(filePath);
    this.#failures.set(code, group);
  }

  progressLine(): string {
    const { done, seen, ok, failed, skippedExisting, bytesBefore, bytesAfter } = this;
    return `${done}/${seen} ok ${ok} failed ${failed} skipped ${skippedExisting} ${bytesBefore}→${bytesAfter}`;
  }

  summary(dryRun: boolean) {
    const { sent, ok, failed, skippedExisting, wouldSend, bytesBefore, bytesAfter } = this;
    const saved = bytesBefore > 0 ? (bytesBefore - bytesAfter) / bytesBefore : 0;
    return {
      sent,
      ok,
      failed,
      skippedExisting,
      wouldSend,
      bytesBefore,
      bytesAfter,
      savedPercent: Math.round(saved * 1000) / 10,
      elapsedMs: Date.now() - this.#started,
      failures: [...this.#failures].map(([code, group]) => ({ code, ...group })),
      dryRun,
    };
  }
}

export function printSummary(summary: ReturnType<Tally["summary"]>): void {
  if (summary.dryRun) console.log(`Dry run: ${summary.wouldSend} file(s) would be sent.`);
  console.log(`Sent: ${summary.sent}`);
  console.log(`Ok: ${summary.ok}`);
  console.log(`Failed: ${summary.failed}`);
  for (const group of summary.failures) {
    console.log(`  ${group.code}: ${group.count}`);
    for (const filePath of group.paths) console.log(`    ${filePath}`);
  }
  console.log(`Skipped existing: ${summary.skippedExisting}`);
  console.log(`Bytes: ${summary.bytesBefore} → ${summary.bytesAfter} (saved ${summary.savedPercent}%)`);
  console.log(`Elapsed: ${(summary.elapsedMs / 1000).toFixed(1)}s`);
}
