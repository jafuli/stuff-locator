// The search clip: the Stuff screen while the query is typed, as a GIF that
// plays once and stays under 5 seconds (WCAG 2.2.2), plus its last frame as a
// poster. Needs ffmpeg and ffprobe on the PATH.
import { execFileSync } from "node:child_process";
import { mkdirSync, statSync } from "node:fs";
import { test, expect } from "../../e2e/fixtures";
import { endDemo, meaningMatch, QUERY, searchBox, startDemo, warmSearch } from "./demo";

const GIF = "docs/media/find-by-meaning.gif";
const POSTER = "docs/media/find-by-meaning-poster.png";
const SIZE = { width: 390, height: 844 };
const LEAD_MS = 300;
const KEY_MS = 100;
const HOLD_MS = 1000;

test.use({ modelNetwork: "cached", connection: "4g", video: { mode: "on", size: SIZE } });

test("search by meaning clip", async ({ page, context }, testInfo) => {
  const recordingStarted = Date.now();
  await startDemo(page);
  await warmSearch(page);
  await searchBox(page).focus();
  await page.waitForTimeout(1000);

  const from = Date.now() - LEAD_MS;
  await page.waitForTimeout(LEAD_MS);
  await searchBox(page).pressSequentially(QUERY, { delay: KEY_MS });
  await expect(meaningMatch(page)).toBeVisible();
  // Let the debounced answer for the full query land before the hold.
  await page.waitForTimeout(300);
  await page.waitForTimeout(HOLD_MS);
  const to = Date.now();
  mkdirSync("docs/media", { recursive: true });
  await page.screenshot({ path: POSTER });

  const video = page.video();
  if (!video) {
    throw new Error("no video was recorded");
  }
  // A second page signs out, so closing this one ends the recording cleanly.
  const after = await context.newPage();
  await page.close();
  const webm = testInfo.outputPath("clip.webm");
  await video.saveAs(webm);

  execFileSync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-ss",
    String((from - recordingStarted) / 1000),
    "-t",
    String((to - from) / 1000),
    "-i",
    webm,
    "-vf",
    `fps=12,scale=${String(SIZE.width)}:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=none`,
    // -1 writes no loop extension at all: the GIF plays once.
    "-loop",
    "-1",
    GIF,
  ]);
  const seconds = Number(
    execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", GIF]).toString(),
  );
  console.log(`${GIF}: ${String(seconds)} s, ${String(Math.round(statSync(GIF).size / 1024))} KB`);
  expect(seconds).toBeLessThan(5);

  await endDemo(after);
});
