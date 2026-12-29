// A throwaway measurement on a tmp/ branch, never merged: which page hears a mouse held past a
// long card's edge, for each way of moving the mouse, and what two rules built on it do.
import { type ElectronApplication, expect, type Page, test } from "@playwright/test";
import koffi from "koffi";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody, cardBodySelector } from "./frames";
import { launchApp } from "./launch";
import { cardScroller, showCard, stageAtRest } from "./stack";

const TITLE = "A long note to copy";
const body = Array.from(
  { length: 5 },
  (_, part) =>
    `<h2>Part ${part + 1}</h2>${Array.from({ length: 14 }, (_, line) => `<p>Part ${part + 1}, sentence ${line + 1}: the walrus ledger waits for its second reading.</p>`).join("")}`,
).join("");

type Point = { x: number; y: number };
type Act = { do: "move" | "down" | "up" | "pause"; ms?: number } & Point;

/** Playwright's mouse: each event goes to the page under the point. */
async function byPlaywright(page: Page, acts: Act[]) {
  for (const act of acts) {
    if (act.do === "move") await page.mouse.move(act.x, act.y);
    else if (act.do === "down") await page.mouse.down();
    else if (act.do === "up") await page.mouse.up();
    else await page.waitForTimeout(act.ms ?? 0);
  }
}

/** Chromium's own synthetic mouse, routed between pages as a real mouse is. */
async function byChromium(page: Page, acts: Act[]) {
  await page.evaluate(
    (actions) =>
      new Promise<void>((resolve) => {
        // biome-ignore lint/suspicious/noExplicitAny: a lab
        (window as any).chrome.gpuBenchmarking.pointerActionSequence(
          [{ source: "mouse", actions }],
          resolve,
        );
      }),
    acts.map((act) =>
      act.do === "pause"
        ? { name: "pause", duration: act.ms }
        : {
            name: act.do === "move" ? "pointerMove" : act.do === "down" ? "pointerDown" : "pointerUp",
            x: Math.round(act.x),
            y: Math.round(act.y),
            ...(act.do === "move" ? {} : { button: 0 }),
          },
    ),
  );
}

/** The X server's own mouse, as a hand moves it: the app cannot tell it from a device. */
async function byScreen(app: ElectronApplication, page: Page, acts: Act[]) {
  const x11 = koffi.load("libX11.so.6");
  const xtst = koffi.load("libXtst.so.6");
  const open = x11.func("void *XOpenDisplay(const char *name)");
  const sync = x11.func("int XSync(void *display, int discard)");
  const close = x11.func("int XCloseDisplay(void *display)");
  const motion = xtst.func(
    "int XTestFakeMotionEvent(void *display, int screen, int x, int y, unsigned long delay)",
  );
  const button = xtst.func(
    "int XTestFakeButtonEvent(void *display, unsigned int button, int press, unsigned long delay)",
  );
  const at = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.getContentBounds(),
  );
  const display = open(null);
  if (!display) throw new Error("no screen");
  try {
    for (const act of acts) {
      if (act.do === "move") motion(display, 0, Math.round(at.x + act.x), Math.round(at.y + act.y), 0);
      else if (act.do === "down") button(display, 1, 1, 0);
      else if (act.do === "up") button(display, 1, 0, 0);
      sync(display, 0);
      await page.waitForTimeout(act.do === "pause" ? (act.ms ?? 0) : 16);
    }
  } finally {
    close(display);
  }
}

let macPoint: unknown;

/** The Mac's own mouse events, posted where a device's are, on GitHub's disposable Mac alone. */
async function byMac(app: ElectronApplication, page: Page, acts: Act[]) {
  const graphics = koffi.load(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
  );
  const foundation = koffi.load(
    "/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation",
  );
  macPoint ??= koffi.struct("LabPoint", { x: "double", y: "double" });
  const create = graphics.func(
    "void *CGEventCreateMouseEvent(void *source, uint32_t type, LabPoint at, uint32_t button)",
  );
  const post = graphics.func("void CGEventPost(uint32_t tap, void *event)");
  const release = foundation.func("void CFRelease(void *thing)");
  const at = await app.evaluate(async ({ app, BrowserWindow }) => {
    const shown = BrowserWindow.getAllWindows()[0]!;
    shown.setPosition(20, 40);
    shown.show();
    app.focus({ steal: true });
    shown.focus();
    await new Promise((done) => setTimeout(done, 1000));
    return shown.getContentBounds();
  });
  let held = false;
  for (const act of acts) {
    if (act.do === "down") held = true;
    if (act.do !== "pause") {
      const kind = act.do === "down" ? 1 : act.do === "up" ? 2 : held ? 6 : 5;
      const event = create(null, kind, { x: at.x + act.x, y: at.y + act.y }, 0);
      post(0, event);
      release(event);
    }
    if (act.do === "up") held = false;
    await page.waitForTimeout(act.do === "pause" ? (act.ms ?? 0) : 16);
  }
}

/** Counts what each page hears of the held mouse. */
async function listen(page: Page) {
  const frame = cardBody(page, TITLE).locator("body");
  await page.evaluate((selector) => {
    // biome-ignore lint/suspicious/noExplicitAny: a lab
    const lab = ((window as any).lab = { inside: 0, past: 0, ups: 0, downs: 0 });
    const box = document.querySelector(selector)!.closest("[data-card-body]")!;
    addEventListener(
      "pointermove",
      (event) => {
        if (event.buttons !== 1) return;
        const edge = box.getBoundingClientRect();
        if (event.clientY > edge.bottom || event.clientY < edge.top) lab.past++;
        else lab.inside++;
      },
      true,
    );
    addEventListener("pointerup", () => lab.ups++, true);
    addEventListener("pointerdown", () => lab.downs++, true);
  }, cardBodySelector(TITLE));
  await frame.evaluate(() => {
    // biome-ignore lint/suspicious/noExplicitAny: a lab
    const lab = ((window as any).lab = { moves: 0, lowest: 0, ups: 0, downs: 0 });
    document.addEventListener(
      "pointermove",
      (event) => {
        if (event.buttons !== 1) return;
        lab.moves++;
        lab.lowest = Math.max(lab.lowest, Math.round(event.clientY));
      },
      true,
    );
    document.addEventListener("pointerup", () => lab.ups++, true);
    document.addEventListener("pointerdown", () => lab.downs++, true);
  });
}

/**
 * Two rules in this lab's own words, built outside the app's code.
 * "window hears": the card scrolls while the window itself hears the held mouse past the edge, and
 * each move the frame hears cancels that.
 * "frame tells": the frame says where the held mouse is on each move it hears, and the window
 * scrolls while that place, or one it heard itself, is past the edge.
 */
async function follow(page: Page, rule: "window hears" | "frame tells") {
  const frame = cardBody(page, TITLE).locator("body");
  await frame.evaluate(() => {
    let held = false;
    const say = (what: string, event: PointerEvent) =>
      parent.postMessage({ lab: what, x: event.clientX, y: event.clientY }, "*");
    document.addEventListener(
      "pointerdown",
      (event) => {
        held = event.button === 0 && event.pointerType === "mouse";
        if (held) say("held", event);
      },
      true,
    );
    document.addEventListener(
      "pointermove",
      (event) => {
        if (held && event.buttons === 1) say("held", event);
      },
      true,
    );
    document.addEventListener(
      "pointerup",
      (event) => {
        if (held) say("let go", event);
        held = false;
      },
      true,
    );
    addEventListener("message", (event) => {
      if (event.data?.lab !== "reach" || !held) return;
      const caret = document.caretPositionFromPoint(
        Math.max(0, Math.min(innerWidth - 1, event.data.x)),
        Math.max(0, Math.min(innerHeight - 1, event.data.y)),
      );
      const selection = getSelection();
      if (caret && selection?.rangeCount) selection.extend(caret.offsetNode, caret.offset);
    });
  });
  await page.evaluate(
    ({ selector, rule }) => {
      const element = document.querySelector<HTMLIFrameElement>(selector)!;
      const scroller = element.closest("[data-card-body]")!;
      let place: { x: number; y: number } | null = null;
      let on = false;
      const tick = () => {
        if (!on) return;
        if (place) {
          const edge = scroller.getBoundingClientRect();
          const past = place.y > edge.bottom ? place.y - edge.bottom : Math.min(0, place.y - edge.top);
          if (past) {
            scroller.scrollTop += Math.sign(past) * Math.min(60, 10 + Math.abs(past));
            const at = element.getBoundingClientRect();
            element.contentWindow!.postMessage(
              { lab: "reach", x: place.x - at.left, y: place.y - at.top },
              "*",
            );
          }
        }
        requestAnimationFrame(tick);
      };
      addEventListener("message", (event) => {
        if (event.source !== element.contentWindow || !event.data?.lab) return;
        if (event.data.lab === "let go") {
          on = false;
          place = null;
          return;
        }
        if (rule === "window hears") place = null;
        else {
          const at = element.getBoundingClientRect();
          place = { x: at.left + event.data.x, y: at.top + event.data.y };
        }
        if (!on) {
          on = true;
          requestAnimationFrame(tick);
        }
      });
      addEventListener(
        "pointermove",
        (event) => {
          if (!on) return;
          if (event.buttons !== 1) on = false;
          else place = { x: event.clientX, y: event.clientY };
        },
        true,
      );
      addEventListener(
        "pointerup",
        () => {
          on = false;
        },
        true,
      );
    },
    { selector: cardBodySelector(TITLE), rule },
  );
}

const RULES = ["main as it is"] as const;
const MICE = ["Chromium"] as const;
const HOLDS = ["nudged"] as const;
/** What comes before the press, to find what makes Chromium's synthetic press reach the card's page. */
const FIRST = ["nothing", "a second's wait", "a play of its own to the point", "a pause between move and press"] as const;

for (const round of [1, 2, 3])
for (const lead of FIRST)
for (const rule of RULES)
  for (const mouse of MICE)
    for (const hold of HOLDS)
      test(`${lead}, ${rule}, ${mouse}, ${hold}, round ${round}`, async () => {
        test.setTimeout(120_000);
        const userDataDir = scratchDir("infinitary-lab-held-drag-");
        const db = openDatabase(userDataDir);
        new CardStore(db).upsert({
          id: "lab-long",
          title: TITLE,
          author: "firstmate",
          meta: "firstmate",
          body,
          actions: [],
          status: "ready",
          priority: 20,
          createdAt: Date.now(),
        });
        db.close();
        const launched = await launchApp({
          userDataDir,
          withMockProvider: true,
          gpuBenchmarking: true,
        });
        const { app, page } = launched;
        try {
          await showCard(page, TITLE);
          const scroller = cardScroller(page);
          await expect
            .poll(() => scroller.evaluate((el) => el.scrollHeight > el.clientHeight + 200))
            .toBe(true);
          await stageAtRest(page);
          await listen(page);
          if (rule !== "main as it is") await follow(page, rule);
          const edge = (await scroller.boundingBox())!;
          const first = (await cardBody(page, TITLE).locator("h2").first().boundingBox())!;
          const from = { x: first.x + 2, y: first.y + first.height / 2 };
          const middle = { x: first.x + 60, y: edge.y + edge.height / 2 };
          const below = { x: first.x + 90, y: edge.y + edge.height + 20 };
          const slide = (a: Point, b: Point, steps: number): Act[] =>
            Array.from({ length: steps }, (_, i) => ({
              do: "move" as const,
              x: a.x + ((b.x - a.x) * (i + 1)) / steps,
              y: a.y + ((b.y - a.y) * (i + 1)) / steps,
            }));
          const acts: Act[] = [
            { do: "move", ...from },
            ...(lead === "a pause between move and press" ? [{ do: "pause" as const, ...from, ms: 200 }] : []),
            { do: "down", ...from },
            ...slide(from, middle, 8),
            ...slide(middle, below, 8),
            ...(hold === "nudged"
              ? Array.from({ length: 40 }, (_, i): Act[] => [
                  { do: "move", x: below.x + (i % 2), y: below.y },
                  { do: "pause", ...below, ms: 50 },
                ]).flat()
              : [{ do: "pause" as const, ...below, ms: 2000 }]),
            { do: "up", ...below },
          ];
          if (lead === "a second's wait") await page.waitForTimeout(1000);
          if (lead === "a play of its own to the point") await byChromium(page, [{ do: "move", ...from }]);
          const before = await page.evaluate(() => [
            document.hasFocus(),
            document.activeElement?.tagName,
            document.activeElement?.getAttribute("title"),
          ]);
          await byChromium(page, acts);
          await page.waitForTimeout(300);
          const frame = cardBody(page, TITLE).locator("body");
          const result = {
            first: lead,
            round,
            rule,
            mouse,
            hold,
            focused: before,
            platform: process.platform,
            // biome-ignore lint/suspicious/noExplicitAny: a lab
            windowHeard: await page.evaluate(() => (window as any).lab),
            // biome-ignore lint/suspicious/noExplicitAny: a lab
            frameHeard: await frame.evaluate(() => (window as any).lab),
            scroll: await scroller.evaluate((el) => ({
              top: Math.round(el.scrollTop),
              most: el.scrollHeight - el.clientHeight,
              seen: el.clientHeight,
            })),
            selected: await frame.evaluate(() => String(getSelection()).length),
            whole: await frame.evaluate((el) => (el as HTMLElement).innerText.length),
            processes: await app.evaluate(({ BrowserWindow }) =>
              BrowserWindow.getAllWindows()[0]!.webContents.mainFrame.framesInSubtree.map((f) => [
                f.osProcessId,
                f.url.slice(0, 30),
              ]),
            ),
          };
          console.log(`LAB ${JSON.stringify(result)}`);
          test.info().annotations.push({ type: "lab", description: JSON.stringify(result) });
        } finally {
          await launched.close();
        }
      });
