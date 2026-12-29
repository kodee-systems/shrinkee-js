/** The exit codes `--help` documents. */
export const Exit = {
  Success: 0,
  /** At least one file failed. */
  Failed: 1,
  /** A wrong command line, or `login` and `whoami` with a rejected key. */
  UsageOrAuth: 2,
  /** A run that cannot go on, or `login` and `whoami` without a network. */
  Fatal: 3,
  Interrupted: 130,
} as const;

/** A command line that cannot be run as written. */
export class UsageError extends Error {}
