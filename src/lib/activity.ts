// The backend's recent trading steps, kept in memory so the diagnostics
// endpoint can show whether Edart is calling and what it decided. Best
// effort: each server instance keeps its own list and loses it on restart.

export type Step = {
  at: string;
  coin: string | null;
  ticker: string | null;
  secondsLeft: number | null;
  verdict: string | null;
  order: string | null;
  placed: { filled: number; remaining: number } | null;
  problem: string | null;
};

const KEEP = 200;
const steps: Step[] = [];

export function record(step: Omit<Step, "at">, now = Date.now()) {
  steps.push({ at: new Date(now).toISOString(), ...step });
  if (steps.length > KEEP) steps.splice(0, steps.length - KEEP);
}

/** Newest first. */
export function recent(limit = 50): Step[] {
  return steps.slice(-limit).reverse();
}
