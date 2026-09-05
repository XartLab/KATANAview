import { test, expect } from "@playwright/test";

test("existing lab keeps strategy context and exposes six navigable component previews", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/lab");
  await expect(page.getByLabel("数据身份")).toContainText("内置示例数据");
  await expect(page.getByRole("link", { name: "返回终端" })).toHaveAttribute("href", "/");
  await expect(page.getByRole("link", { name: "管理因子与策略" })).toHaveAttribute(
    "href",
    "/lab/manage",
  );
  await page.screenshot({
    path: ".scratch/openalice-integration/lab-after-dashboard.png",
    animations: "disabled",
    fullPage: true,
  });

  await page.getByRole("tab", { name: "组件库", exact: true }).click();
  const selector = page.getByRole("combobox", { name: "选择策略" });
  const secondId = await selector.locator("option").nth(1).getAttribute("value");
  await selector.selectOption(secondId!);
  await expect(selector).toHaveValue(secondId!);
  await expect(page.getByRole("tabpanel")).toHaveAttribute(
    "aria-labelledby",
    (await page.getByRole("tab", { name: "组件库", exact: true }).getAttribute("id")) as string,
  );

  const links = page.getByRole("navigation", { name: "组件目录" }).getByRole("link");
  await expect(links).toHaveCount(6);
  for (let index = 0; index < 6; index++) {
    const link = links.nth(index);
    const target = await link.getAttribute("href");
    await link.click();
    await expect(page.locator(target!)).toBeInViewport();
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: ".scratch/openalice-integration/lab-after-gallery.png",
    animations: "disabled",
    fullPage: true,
  });
  await page.getByRole("tab", { name: "回测仪表盘", exact: true }).click();
  await expect(selector).toHaveValue(secondId!);
  await expect(page.getByRole("heading", { name: "权益曲线与回撤" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("lab keyboard tabs and narrow layout retain controls without page overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/lab");
  const dashboard = page.getByRole("tab", { name: "回测仪表盘", exact: true });
  const gallery = page.getByRole("tab", { name: "组件库", exact: true });
  await dashboard.focus();
  await page.keyboard.press("ArrowRight");
  await expect(gallery).toBeFocused();
  await expect(gallery).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("combobox", { name: "选择策略" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "组件目录" })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
  ).toBe(true);
  await page.screenshot({
    path: ".scratch/openalice-integration/lab-after-mobile.png",
    animations: "disabled",
    fullPage: true,
  });
  await gallery.focus();
  await page.keyboard.press("Home");
  await expect(dashboard).toBeFocused();
  await expect(dashboard).toHaveAttribute("aria-selected", "true");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
  ).toBe(true);
  const heatmap = page.locator(".bt-dash-row .bt-heatmap");
  await expect(heatmap).toBeVisible();
  expect(
    await heatmap.evaluate((element) => {
      element.scrollLeft = 100;
      return element.scrollWidth > element.clientWidth && element.scrollLeft > 0;
    }),
  ).toBe(true);
});
