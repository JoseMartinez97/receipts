import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mediaDir = path.join(rootDir, "docs/media");
const tmpDir = path.join(rootDir, ".tmp-demo-video");
mkdirSync(mediaDir, { recursive: true });
mkdirSync(tmpDir, { recursive: true });

const require = createRequire(path.join(rootDir, "apps/web/package.json"));
const { chromium } = require("@playwright/test");

async function main() {
  const srv = spawn(process.execPath, [path.join(rootDir, "scripts/preview-prod.mjs")], {
    env: { ...process.env, PORT: "4177" },
    stdio: "ignore",
  });

  await new Promise((r) => setTimeout(r, 1200));

  let webmPath = null;
  try {
    const browser = await chromium.launch();
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      recordVideo: { dir: tmpDir, size: { width: 1280, height: 800 } },
    });
    const page = await context.newPage();

    // 1. Land on Daily 5-Round Game ("Spot the F1 Stat Lie")
    await page.goto("http://127.0.0.1:4177/");
    await page.waitForFunction(() =>
      document
        .querySelector("[data-testid=engine-status]")
        ?.textContent?.includes("66,484 clean laps"),
    );
    await page.getByTestId("daily-panel").waitFor({ state: "visible" });
    await page.waitForTimeout(2200);

    // 2. Answer Round 1 -> reveals F1 Telemetry Verdict Monitor + Visualizer
    await page.getByTestId("verdict-verified").click();
    await page.getByTestId("receipt-card").waitFor({ state: "visible" });
    await page.waitForTimeout(1600);
    await page.screenshot({
      path: path.join(mediaDir, "daily-game.png"),
      fullPage: true,
    });
    await page.waitForTimeout(1800);

    // 3. Switch to Explore Data (LAW vs TSU 2023 Dutch GP Simpson's Paradox) + open SQL Inspector
    await page.getByTestId("mode-explorer-btn").click();
    await page.waitForFunction(() =>
      document.querySelector("[data-testid=primary-kpi]")?.textContent?.includes("80.266s"),
    );
    await page.getByTestId("toggle-inspector-btn").click();
    await page.getByTestId("inspector-sql").waitFor({ state: "visible" });
    await page.waitForTimeout(1600);
    await page.screenshot({
      path: path.join(mediaDir, "simpson-explorer.png"),
      fullPage: false,
    });
    await page.waitForTimeout(2800);

    // 4. Click "Break down by compound" -> shows tyre compound rings proving LAW beat TSU on both
    await page.getByRole("button", { name: /Break down by compound/ }).click();
    await page.getByRole("cell", { name: "INTERMEDIATE" }).waitFor({ state: "visible" });
    await page.waitForTimeout(3200);

    const video = page.video();
    await context.close();
    await browser.close();
    webmPath = video ? await video.path() : null;
  } finally {
    srv.kill();
  }

  if (!webmPath) {
    throw new Error("Playwright did not produce a video file");
  }

  const mp4Path = path.join(mediaDir, "demo.mp4");
  const gifPath = path.join(mediaDir, "demo.gif");
  const palettePath = path.join(tmpDir, "palette.png");

  // Convert to web-ready MP4
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-i",
      webmPath,
      "-c:v",
      "libx264",
      "-preset",
      "medium",
      "-crf",
      "23",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      mp4Path,
    ],
    { stdio: "inherit" },
  );

  // Two-pass optimized palette GIF (12 fps, 960px wide, < 8 MB)
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-i",
      webmPath,
      "-vf",
      "fps=12,scale=960:-1:flags=lanczos,palettegen=stats_mode=diff",
      palettePath,
    ],
    { stdio: "inherit" },
  );

  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-i",
      webmPath,
      "-i",
      palettePath,
      "-lavfi",
      "fps=12,scale=960:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3",
      gifPath,
    ],
    { stdio: "inherit" },
  );

  rmSync(tmpDir, { recursive: true, force: true });

  const mp4Mb = (statSync(mp4Path).size / (1024 * 1024)).toFixed(2);
  const gifMb = (statSync(gifPath).size / (1024 * 1024)).toFixed(2);
  console.log(`\nGenerated:\n- ${mp4Path} (${mp4Mb} MB)\n- ${gifPath} (${gifMb} MB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
