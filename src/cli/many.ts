import { existsSync } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { isFatalApiError } from "../errors.js";
import type { ShrinkeeClient } from "../node-client.js";
import type { ManyInput, ManyOptions, ManyResult } from "../process-many.js";
import { Exit } from "./exit.js";
import { planInputs, type PlannedInput } from "./inputs.js";
import { plannedTarget, predictedContentType, writeFileAtomic } from "./output.js";
import { printSummary, Tally } from "./summary.js";

export type ManyRun = {
  positionals: string[];
  /** Whether outputs mirror the input tree under `out`. */
  tree: boolean;
  out?: string;
  recursive: boolean;
  overwrite: boolean;
  dryRun: boolean;
  quiet: boolean;
  json: boolean;
  concurrency?: number;
  /** Not set for a dry run, which sends nothing. */
  client: ShrinkeeClient | undefined;
  options: ManyOptions;
};

/** Windows and macOS keep one file for names that differ only in case. */
function targetKey(target: string): string {
  const path = resolve(target);
  return process.platform === "linux" ? path : path.toLowerCase();
}

/** Runs the files through the API, stopping cleanly on Ctrl+C. */
export async function executeCliMany(run: ManyRun): Promise<number> {
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.on("SIGINT", interrupt);
  try {
    const code = await processFiles(run, controller.signal);
    return controller.signal.aborted ? Exit.Interrupted : code;
  } finally {
    process.off("SIGINT", interrupt);
  }
}

async function processFiles(run: ManyRun, signal: AbortSignal): Promise<number> {
  if (run.tree && run.out && !run.dryRun) await mkdir(run.out, { recursive: true });

  const tally = new Tally();
  const pending = new Map<string, PlannedInput>();
  const interactive = process.stderr.isTTY === true && !run.quiet && !run.json;
  const perFile = process.stdout.isTTY !== true && !run.quiet && !run.json;
  let fatal = false;
  /** Each output of this run, and the input it is for. */
  const claimed = new Map<string, string>();
  const sameName: string[] = [];

  const showProgress = () => {
    if (interactive) process.stderr.write(`\r${tally.progressLine()}`);
  };

  /**
   * The files still to send. An output that exists is skipped unless `--overwrite` is set, and a file
   * whose output another file has is not sent, so that no paid result overwrites another.
   */
  async function* feed(): AsyncGenerator<ManyInput> {
    for await (const planned of planInputs(run.positionals, run.recursive)) {
      if (signal.aborted) return;
      tally.seen += 1;
      const contentType = predictedContentType(planned.inputPath, run.options.params.format);
      const target = plannedTarget(planned, run, contentType);
      const key = targetKey(target);
      const other = claimed.get(key);
      if (other === planned.inputPath) {
        // The same file, named twice.
        tally.seen -= 1;
        continue;
      }
      claimed.set(key, other ?? planned.inputPath);
      if (other !== undefined) {
        tally.fail("OUTPUT_NAME_CONFLICT", planned.inputPath);
        tally.done += 1;
        sameName.push(`${planned.inputPath} has the same output as ${other}: ${target}`);
        if (perFile) console.log(`failed ${planned.inputPath} OUTPUT_NAME_CONFLICT`);
        showProgress();
      } else if (!run.overwrite && existsSync(target)) {
        tally.skippedExisting += 1;
        tally.done += 1;
        if (perFile) console.log(`skipped ${planned.inputPath}`);
        showProgress();
      } else if (run.dryRun) {
        tally.wouldSend += 1;
        tally.done += 1;
        if (!run.quiet && !run.json) console.log(planned.inputPath);
        showProgress();
      } else {
        pending.set(planned.inputPath, planned);
        yield { id: planned.inputPath, file: planned.inputPath };
      }
    }
  }

  const record = async (outcome: ManyResult) => {
    const planned = pending.get(outcome.id) ?? { inputPath: outcome.id, relativePath: basename(outcome.id) };
    pending.delete(outcome.id);
    tally.done += 1;
    if (outcome.ok) {
      tally.sent += 1;
      tally.ok += 1;
      const target = plannedTarget(planned, run, outcome.result.contentType);
      await mkdir(dirname(target), { recursive: true });
      await writeFileAtomic(target, outcome.result.bytes);
      tally.bytesBefore += await stat(outcome.id).then(
        (info) => info.size,
        () => 0,
      );
      tally.bytesAfter += outcome.result.bytes.byteLength;
      if (perFile) console.log(`ok ${outcome.id}`);
      return;
    }
    const { error } = outcome;
    const stopped = error.code === "ABORTED_AFTER_FATAL";
    if (!stopped && error.details.local !== true) tally.sent += 1;
    tally.fail(error.code, outcome.id);
    if (isFatalApiError(error)) {
      fatal = true;
      console.error(`${error.code}: ${error.message}`);
    }
    if (perFile) console.log(`failed ${outcome.id} ${error.code}`);
  };

  if (run.client) {
    const control = { concurrency: run.concurrency, signal };
    for await (const outcome of run.client.processMany(feed(), run.options, control)) {
      await record(outcome);
      showProgress();
    }
  } else {
    // A dry run yields nothing, so this one step walks every input.
    await feed().next();
  }

  if (interactive) process.stderr.write("\n");
  if (sameName.length > 0) {
    console.error(`Not sent, rename one of each pair:\n  ${sameName.slice(0, 10).join("\n  ")}`);
  }
  const summary = tally.summary(run.dryRun);
  if (run.json) console.log(JSON.stringify(summary));
  else printSummary(summary);

  if (fatal) return Exit.Fatal;
  return tally.failed > 0 ? Exit.Failed : Exit.Success;
}
