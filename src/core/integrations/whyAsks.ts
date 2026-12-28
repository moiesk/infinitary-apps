import { type AllowWhy, dayStart } from "@shared/allowMenu";
import type { IntegrationAllowance, IntegrationAsk } from "@shared/writeAsk";
import type { ModeKeep } from "../yeses/outsideYeses";
import type { PastAsks } from "./askStore";

/** The allowance no longer binds: the person changed the action's rule, or the action changed. */
export type EndedYes = "rule" | "changed";

/**
 * Why a task's call waits on the person's card (docs/integrations.md, "Why it
 * asks"). Its caller, the one consent check, decided to ask and passes what
 * it decided on.
 */
export function whyActionAsks(facts: {
  connection: string;
  action: string;
  mode?: ModeKeep;
  /** The task's allowances of this action, each with how it ended, if it did. */
  allowances: readonly { allowance: IntegrationAllowance; ended?: EndedYes }[];
  /** The asks the person answered, of this task and of the others in its project. */
  past: PastAsks | undefined;
  now: number;
}): AllowWhy {
  const { mode, allowances, past } = facts;
  if (mode) return { reason: "once" in mode ? "ask-first" : "reviewed" };
  if (allowances.some(({ ended }) => !ended)) return { reason: "other-place" };
  const ended = allowances.at(-1)?.ended;
  if (ended) return { reason: "ended", how: ended };
  const same = (ask: IntegrationAsk) =>
    ask.by === undefined &&
    ask.connection === facts.connection &&
    ask.action === facts.action &&
    (ask.outcome?.kind === "ran" || ask.outcome?.kind === "allowed");
  const own = past?.own
    .filter(same)
    .sort((a, b) => (a.sentAt ?? 0) - (b.sentAt ?? 0))
    .at(-1);
  if (own) return own.given === "once" ? { reason: "once" } : { reason: "ended" };
  const today = dayStart(facts.now);
  const others = (past?.others ?? []).filter((asks) =>
    asks.some((ask) => same(ask) && (ask.sentAt ?? 0) >= today),
  );
  return { reason: "first", others: others.length };
}
