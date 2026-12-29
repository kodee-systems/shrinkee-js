import { existsSync } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import { basename, dirname } from "node:path";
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

  const showProgress = () => {
    if (interactive) process.stderr.write(`\r${tally.progressLine()}`);
  };

  /** The files still to send: an output that exists is skipped unless `--overwrite` is set. */
  async function* feed(): AsyncGenerator<ManyInput> {
    for await (const planned of planInputs(run.positionals, run.recursive)) {
      if (signal.aborted) return;
      tally.seen += 1;
      const contentType = predictedContentType(planned.inputPath, run.options.params.format);
      if (!run.overwrite && existsSync(plannedTarget(planned, run, contentType))) {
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
  const summary = tally.summary(run.dryRun);
  if (run.json) console.log(JSON.stringify(summary));
  else printSummary(summary);

  if (fatal) return Exit.Fatal;
  return tally.failed > 0 ? Exit.Failed : Exit.Success;
}
