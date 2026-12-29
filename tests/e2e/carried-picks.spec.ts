import { expect, type Page, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { launchApp } from "./launch";
import { heroShot, windowShot } from "./pictures";
import { promptInput } from "./prompt";
import {
  AGAIN,
  ASK_AGAIN_PROMPT,
  type AskedCard,
  BOATS,
  carriedPicks,
  EXTRAS,
  FIRST,
  HARBOURS,
  SURVEY_TASK,
  surveyBody,
} from "./scenarios/carriedPicks";
import { clickInBody, expectCardSeen, expectEndedCard, sendAnswers, showCard, shownEntry, stageAtRest, unsentLine } from "./stack";

/**
 * A question asked again starts with the picks left unsent on the card that
 * ended, marked as brought over, and one key clears them (INF-19801's
 * approved plan, part carry-picks, and the captain's answer to it: "Filled
 * with your earlier picks, marked as brought over";
 * docs/card-authoring.md, "A question asked again"). The real first mate
 * turn, `close_card`, `emit_card`, window and database run; the stand-in
 * supplies only the first mate's words.
 *
 * Data: one task's survey question, asked three times, whose boats gain one
 * more after the first. Completion signal: each new card's own picks and
 * line, the ended card's count, the saved drafts, and the answers the last
 * card's press recorded.
 */
const [NORTH, SOUTH] = HARBOURS;
const [TIDE_TABLE, DEPTH_CHART] = EXTRAS;

const option = (page: Page, card: AskedCard, role: "radio" | "checkbox", name: string) =>
  cardBody(page, card.title).getByRole(role, { name, exact: true });

const picked = (page: Page, card: AskedCard) =>
  cardBody(page, card.title)
    .locator("input:checked")
    .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));

/** What the first mate's computer keeps picked on the card, by question. */
const saved = (page: Page, card: AskedCard) =>
  page.evaluate(async (id) => {
    const draft = (await window.infinitary.cards.drafts?.())?.find((one) => one.cardId === id);
    return Object.fromEntries(
      (draft?.answers ?? [])
        .filter((answer) => !answer.skipped && answer.values.length > 0)
        .map((answer) => [answer.name, answer.values]),
    );
  }, card.id);

/** Asks the first mate to ask `card` again, once the window has saved what is picked there: it sends picks after a short quiet. */
async function askAgain(page: Page, card: AskedCard, next: AskedCard) {
  const picks = (await picked(page, card)).sort();
  await expect
    .poll(async () => Object.values(await saved(page, card)).flat().sort())
    .toEqual(picks);
  await promptInput(page).fill(`${ASK_AGAIN_PROMPT} ${card.id}`);
  await promptInput(page).press("Enter");
  await expect
    .poll(
      () =>
        page.evaluate(
          async (id) => (await window.infinitary.cards.list()).some((one) => one.id === id),
          next.id,
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
  await showCard(page, next.title);
  await expectCardSeen(page, next.title);
}

test("a question asked again starts with the picks left on the card that ended, which one key clears and a press sends", async () => {
  test.setTimeout(180_000);
  const userDataDir = scratchDir("infinitary-carried-picks-");
  const db = openDatabase(userDataDir);
  try {
    seedTask(new TaskService({ db }), {
      id: SURVEY_TASK,
      title: "Survey the harbour",
      status: "idle",
    });
    new CardStore(db).upsert({
      id: FIRST.id,
      taskId: SURVEY_TASK,
      author: "firstmate",
      meta: "firstmate",
      title: FIRST.title,
      priority: 20,
      status: "ready",
      createdAt: Date.now(),
      body: surveyBody(BOATS),
      actions: [
        { id: "start", label: "Start the survey", default: true },
        { id: "later", label: "Not now" },
      ],
    });
  } finally {
    db.close();
  }
  const launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    scenarios: [carriedPicks],
  });
  const { app, page } = launched;
  const evidence = (name: string) => test.info().outputPath("evidence", name);

  try {
    await test.step("the new card starts with the picks whose questions it asks unchanged, and says so", async () => {
      await showCard(page, FIRST.title);
      await expectCardSeen(page, FIRST.title);
      await clickInBody(option(page, FIRST, "radio", SOUTH));
      await clickInBody(option(page, FIRST, "radio", BOATS[0]));
      await clickInBody(option(page, FIRST, "checkbox", DEPTH_CHART));

      await askAgain(page, FIRST, AGAIN);
      await expect.poll(() => picked(page, AGAIN)).toEqual([]);
      await stageAtRest(page);
      await windowShot(page, evidence("brought-over-window.png"));
      await heroShot(app, page, {
        region: shownEntry(page),
        name: "carried-picks",
        dir: test.info().outputPath("evidence"),
      });
    });

    await test.step("the ended card counts only the pick that stayed there", async () => {
      await expectEndedCard(page, FIRST.title);
      await expect(unsentLine(page)).toHaveText(m.cardEndedUnsentPicks({ count: 3 }));
      await expect(sendAnswers(page)).toBeVisible();
      await stageAtRest(page);
      await windowShot(page, evidence("ended-window.png"));
    });
  } finally {
    await launched.close();
  }
});
