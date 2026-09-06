import { expect, test } from "@playwright/test";

test.describe("TPO canvas idle size", () => {
  test.use({ viewport: { width: 1600, height: 1000 } });

  test("does not oscillate CSS size or grow scrollbars at idle", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.clear();
    });
    await page.goto("/");
    const commandBar = page.locator('[aria-label="命令行"]');
    await expect(commandBar).toBeVisible();
    await commandBar.fill("TPO");
    await page.keyboard.press("Enter");

    const canvas = page.locator("canvas.tpo-canvas").first();
    await expect(canvas).toBeVisible({ timeout: 15_000 });
    await expect(canvas).toHaveAttribute("aria-label", /TPO 字母格/);

    const samples = await canvas.evaluate(async (node) => {
      const c = node as HTMLCanvasElement;
      const wrap = c.parentElement;
      const body = c.closest(".tpo-body") as HTMLElement | null;
      if (!wrap || !body) return [];
      const out: Array<{ css: string; wrap: string; sb: string }> = [];
      const t0 = performance.now();
      await new Promise<void>((resolve) => {
        const tick = () => {
          out.push({
            css: `${c.clientWidth}x${c.clientHeight}`,
            wrap: `${wrap.clientWidth}x${wrap.clientHeight}`,
            sb: `${body.offsetWidth - body.clientWidth},${body.offsetHeight - body.clientHeight}`,
          });
          if (performance.now() - t0 < 1200) requestAnimationFrame(tick);
          else resolve();
        };
        requestAnimationFrame(tick);
      });
      return out;
    });

    expect(samples.length).toBeGreaterThan(20);
    const uniqueCss = [...new Set(samples.map((s) => s.css))];
    const uniqueWrap = [...new Set(samples.map((s) => s.wrap))];
    const uniqueSb = [...new Set(samples.map((s) => s.sb))];
    expect(uniqueCss, `canvas CSS jitter: ${uniqueCss.join(" | ")}`).toHaveLength(1);
    expect(uniqueWrap, `wrap CSS jitter: ${uniqueWrap.join(" | ")}`).toHaveLength(1);
    expect(uniqueSb).toEqual(["0,0"]);
    expect(samples[0]?.css).toBe(samples[0]?.wrap);
  });
});
