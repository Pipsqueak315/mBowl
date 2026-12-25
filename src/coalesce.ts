// v2.1 P13: run one async job at a time, folding bursts together.
//
//   schedule() -- run soon (after `delayMs`); calls inside the window share one run.
//   run()      -- run now. The returned promise settles after a run that STARTED
//                 after this call, so the caller's own change is always included
//                 (Export and Restore depend on that).
//   flush()    -- if a run is scheduled or in flight, finish it; otherwise nothing.
//
// Pure (no React Native imports) so scripts/checks can test it.
export type Coalescer = {
  schedule: () => void;
  run: () => Promise<void>;
  flush: () => Promise<void>;
};

export function createCoalescer(job: () => Promise<void>, delayMs: number): Coalescer {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> | null = null;
  let queued: Promise<void> | null = null;

  function start(): Promise<void> {
    const p = (async () => {
      try {
        await job();
      } catch (e) {
        console.error('[coalesce] job failed', e);
      }
    })().then(() => {
      if (running === p) running = null;
    });
    running = p;
    return p;
  }

  function run(): Promise<void> {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    // One already waiting starts after this call, so it includes this change.
    // Checked first: between two runs `running` is empty for a moment, and a
    // second job used to be able to start beside the waiting one (A1-4).
    if (queued) return queued;
    if (!running) return start();
    // One in flight may have read the data before this change: queue one more.
    queued = running.then(() => {
      queued = null;
      return start();
    });
    return queued;
  }

  return {
    run,
    schedule() {
      // Trailing edge from the FIRST call, so steady edits can't put it off.
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        void run();
      }, delayMs);
    },
    flush() {
      if (timer) return run();
      return queued ?? running ?? Promise.resolve();
    },
  };
}
