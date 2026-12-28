import { type AllowWhy, dayStart } from "@shared/allowMenu";
import type { HistoryItem } from "./journal";
import { intentTask } from "./requesters";
import type { TaskUses } from "./taskUses";

/**
 * What the protected owner remembers of a task's earlier yeses that its
 * journal does not say: which kind each was. Process-local, so after a restart
 * a card says only that the earlier yes ended.
 */
export class PastYeses {
  private readonly held = new Map<string, "once" | "settings">();

  /** The person allowed this task these secrets for one use. */
  once(task: string, refs: readonly string[]): void {
    this.note(task, refs, "once");
  }

  /** The person ended this task's allowance in Settings. */
  endedInSettings(task: string, refs: readonly string[]): void {
    this.note(task, refs, "settings");
  }

  last(task: string, refs: readonly string[]): "once" | "settings" | undefined {
    const [first, ...rest] = refs.map((ref) => this.held.get(key(task, ref)));
    return rest.every((one) => one === first) ? first : undefined;
  }

  clear(): void {
    this.held.clear();
  }

  private note(task: string, refs: readonly string[], how: "once" | "settings"): void {
    for (const ref of refs) this.held.set(key(task, ref), how);
  }
}

const key = (task: string, ref: string) => JSON.stringify([task, ref]);

/**
 * Why a task's use waits on the person's card (docs/secrets.md, "Why it
 * asks"). Its caller decided to ask and passes what it decided on.
 */
export function whySecretAsks(facts: {
  task: string;
  refs: readonly string[];
  /** The device id of the computer that runs it; absent here. */
  computer?: string;
  /** A saved Ask rule or setting covers it. */
  ruled: boolean;
  allowances: Pick<TaskUses, "misses">;
  past: PastYeses;
  history: readonly HistoryItem[];
  sameProject: (other: string) => boolean;
  now: number;
}): AllowWhy {
  const { task, refs } = facts;
  if (facts.ruled) return { reason: "asks-each" };
  const missed = facts.allowances.misses(task, facts.computer, refs);
  if (missed) return { reason: missed };
  // A yes the person pressed for these secrets; a saved rule's or a setting's is none.
  const pressed = facts.history.filter(
    (use) =>
      (use.approval === "local" || use.approval === "remote") &&
      refs.every((ref) => use.secrets.includes(ref)),
  );
  if (pressed.some((use) => intentTask(use.intent) === task)) {
    const last = facts.past.last(task, refs);
    if (last === "once") return { reason: "once" };
    return { reason: "ended", ...(last ? { how: last } : {}) };
  }
  const today = dayStart(facts.now);
  const others = new Set(
    pressed.flatMap((use) => {
      const other = use.requestedAt >= today ? intentTask(use.intent) : undefined;
      return other && facts.sameProject(other) ? [other] : [];
    }),
  );
  return { reason: "first", others: others.size };
}
