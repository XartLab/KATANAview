// TV 图表布局按工作区分命名空间；关闭工作区时只清理该工作区的键（tv-chart-page-parity §2.3）。
import { expect, test, type Page } from "@playwright/test";

const WS_KEY = "terminal-workspaces-v2";

async function openTerminal(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.locator(".dashboard-grid")).toBeVisible({ timeout: 30_000 });
}

async function workspaceIds(page: Page): Promise<string[]> {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as
      | { workspaces?: Array<{ id: string }> }
      | Array<{ id: string }>;
    const list = Array.isArray(parsed) ? parsed : (parsed.workspaces ?? []);
    return list.map((w) => w.id);
  }, WS_KEY);
}

test("closing a workspace removes only that workspace's TV layout keys", async ({ page }) => {
  await openTerminal(page);
  // 新建第二个工作区（任意模板），使关闭按钮出现
  await page.getByRole("button", { name: "新建工作区" }).click();
  await page.locator("[data-template-action]").first().click();
  await expect(page.locator(".workspace-tab-close")).toHaveCount(2);
  const ids = await workspaceIds(page);
  expect(ids.length).toBeGreaterThanOrEqual(2);
  const [keep, doomed] = [ids[0], ids[1]];

  await page.evaluate(
    ([a, b]) => {
      localStorage.setItem(`katana.tv.${a}.charts`, JSON.stringify({ schemaVersion: 1, data: [] }));
      localStorage.setItem(`katana.tv.${b}.charts`, JSON.stringify({ schemaVersion: 1, data: [] }));
      localStorage.setItem(
        `katana.tv.${b}.studyTemplates`,
        JSON.stringify({ schemaVersion: 1, data: [] }),
      );
    },
    [keep, doomed],
  );

  const doomedName = await page
    .locator(".workspace-tab")
    .nth(1)
    .locator(".workspace-tab-label")
    .innerText();
  await page.getByRole("button", { name: `关闭 ${doomedName}` }).click();

  const remaining = await page.evaluate(() =>
    Object.keys(localStorage).filter((k) => k.startsWith("katana.tv.")),
  );
  expect(remaining).toEqual([`katana.tv.${keep}.charts`]);
});
