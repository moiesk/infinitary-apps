import type { Scenario, ScenarioAnswer } from "../mockProvider";
import { WITHDRAW_REASON } from "./endedCardPicks";

/**
 * A first mate that withdraws its question about a task and asks it again on
 * a new card, in one turn (INF-19801's approved plan, part carry-picks: a
 * person's unsent picks on eight withdrawn cards had to be made again). The
 * captain's message names the card to withdraw; the new one asks for the
 * harbour and the extras as before, and for the boat with one more to pick.
 */
export const ASK_AGAIN_PROMPT = "ask me again about the card";
export const SURVEY_TASK = "survey01";

export const HARBOURS = ["North Basin", "South Basin"] as const;
export const BOATS = ["Pilot boat", "Survey launch"] as const;
export const MORE_BOATS = [...BOATS, "Tug"] as const;
export const EXTRAS = ["Tide table", "Depth chart"] as const;

const slug = (label: string) => label.toLowerCase().replaceAll(" ", "-");
const radios = (name: string, legend: string, options: readonly string[]) =>
  `<fieldset data-inf-options-only><legend>${legend}</legend>${options
    .map(
      (label) =>
        `<label><input type="radio" name="${name}" value="${slug(label)}" required> ${label}</label>`,
    )
    .join("")}</fieldset>`;

/** The survey's three questions: the extras may be skipped, which sends their Default, the tide table. */
export const surveyBody = (boats: readonly string[]) =>
  `<p>The boat is free on Thursday.</p>${radios("harbour", "Which harbour?", HARBOURS)}${radios("boat", "Which boat goes out?", boats)}<fieldset data-inf-options-only><legend>What goes along?</legend>${EXTRAS.map(
    (label, at) =>
      `<label><input type="checkbox" name="extras" value="${slug(label)}"${at === 0 ? " data-inf-recommended" : ""}> ${label}</label>`,
  ).join("")}</fieldset>`;

export type AskedCard = { id: string; title: string };
export const FIRST: AskedCard = {
  id: "card-fm-survey-first",
  title: "Choose where the survey starts",
};
export const AGAIN: AskedCard = {
  id: "card-fm-survey-again",
  title: "Choose where the moved survey starts",
};
export const ONCE_MORE: AskedCard = {
  id: "card-fm-survey-once-more",
  title: "Choose where the survey starts on Monday",
};
const ASKED = [FIRST, AGAIN, ONCE_MORE];

export const carriedPicks: Scenario =
  () =>
  ({ isFirstmate, wantsStream, latestUserTail, hasToolResults }): ScenarioAnswer | undefined => {
    if (!isFirstmate || !wantsStream || hasToolResults) return undefined;
    const at = ASKED.findIndex((card) => latestUserTail.includes(`${ASK_AGAIN_PROMPT} ${card.id}`));
    const next = ASKED[at + 1];
    if (at < 0 || !next) return undefined;
    return {
      calls: [
        { name: "close_card", args: { card_id: ASKED[at]?.id, reason: WITHDRAW_REASON } },
        {
          name: "emit_card",
          args: {
            id: next.id.replace("card-fm-", ""),
            title: next.title,
            body: surveyBody(MORE_BOATS),
            task_id: SURVEY_TASK,
            asking: true,
            actions: [
              { id: "start", label: "Start the survey", default: true },
              { id: "later", label: "Not now" },
            ],
          },
        },
      ],
    };
  };
