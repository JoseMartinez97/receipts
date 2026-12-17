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

    // 1. Open default Germany checkout conversion question & wait for receipt (~4s)
    await page.goto("http://127.0.0.1:4177/");
    await page.waitForFunction(() =>
      document.querySelector("[data-testid=engine-status]")?.textContent?.includes("25,525 rows"),
    );
    await page.waitForFunction(() =>
      document
        .querySelector("[data-testid=receipt-stamp]")
        ?.textContent?.includes("VERIFIED WITH CAVEATS"),
    );
    await page.waitForTimeout(3200);

    // 2. Tear & pin the receipt (~3.5s)
    await page.getByTestId("tear-pin-btn").click();
    await page.waitForTimeout(3200);

    // 3. Activate Liar Mode -> Trap 1 (~~29.1%~~ Correct: 28.6%) + Reveal trick (~7s)
    await page.getByTestId("liar-mode-toggle").click();
    await page.waitForFunction(() =>
      document
        .querySelector("[data-testid=receipt-corrected-value]")
        ?.textContent?.includes("28.6%"),
    );
    await page.waitForTimeout(2600);
    await page.getByTestId("reveal-trick-btn").click();
    await page.getByTestId("liar-explanation").waitFor({ state: "visible" });
    await page.waitForTimeout(3500);

    // 4. Next lie -> Trap 2 (Simpson REJECTED for false causal prose) + Reveal trick (~7.5s)
    await page.getByTestId("next-lie-btn").click();
    await page.waitForFunction(() =>
      document.body.textContent?.includes("CONTRADICTED_CAUSAL_PROSE"),
    );
    await page.waitForTimeout(2800);
    await page.getByTestId("reveal-trick-btn").click();
    await page.getByTestId("liar-explanation").waitFor({ state: "visible" });
    await page.waitForTimeout(4200);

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
