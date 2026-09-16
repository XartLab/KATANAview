import { expect, test, type Page } from "@playwright/test";

/**
 * Shell 几何契约断言（tasks.md:30；权威视口 1440x1000，次要视口 1280x900）。
 *
 * 判据来自 `openspec/changes/tradingview-design-alignment/design.md:26-33` 的
 * 协调带表，以及 `design.md:17` 的「workspace 至少占 1440x1000 画面 86%」。
 * 这里断言的是几何契约本身，不是某次截图的像素：带高漂移、chrome 长胖、
 * 或某个带内控件把带撑高（静默裁切，design.md:157 明令禁止）都会让用例红。
 */

type BandBox = { y: number; h: number };

type BandMetrics = {
  y: number;
  h: number;
  /** 相对带顶的最深子元素底边；超过带高即为静默竖向裁切。 */
  deepestChildBottom: number;
  overflowX: string;
};

const BAND_SELECTORS = {
  commandBar: ".command-bar",
  ticker: ".ticker-tape",
  truthRibbon: ".truth-ribbon",
  workspaceTabs: ".workspace-tabs",
  workspace: ".terminal-main",
  statusFooter: ".status-bar",
} as const;

type BandName = keyof typeof BAND_SELECTORS;

/** design.md:26-33 的带高，两个视口都适用（只有 workspace 高度随视口变化）。 */
const EXPECTED_BANDS: Record<Exclude<BandName, "workspace">, BandBox> = {
  commandBar: { y: 0, h: 40 },
  ticker: { y: 40, h: 24 },
  truthRibbon: { y: 64, h: 24 },
  workspaceTabs: { y: 88, h: 28 },
  statusFooter: { y: -1, h: 22 }, // y 由视口高度推出，见下
};

const CHROME_TOP = 116; // 40 + 24 + 24 + 28
const FOOTER_H = 22;

async function readBands(page: Page) {
  return page.evaluate((selectors) => {
    const read = (selector: string): BandMetrics => {
      const el = document.querySelector(selector);
      if (!el) throw new Error(`shell band 缺失: ${selector}`);
      const rect = el.getBoundingClientRect();
      // deepestChildBottom 相对带顶；> 带高即为静默竖向裁切
      const deepest = Math.max(
        0,
        ...[...el.querySelectorAll("*")].map((child) => {
          const b = child.getBoundingClientRect();
          return Math.round(b.y + b.height - rect.y);
        }),
      );
      return {
        y: Math.round(rect.y),
        h: Math.round(rect.height),
        deepestChildBottom: deepest,
        overflowX: getComputedStyle(el).overflowX,
      };
    };
    const out: Record<string, BandMetrics> = {};
    for (const [name, selector] of Object.entries(selectors)) out[name] = read(selector);
    return { bands: out, viewportHeight: window.innerHeight };
  }, BAND_SELECTORS);
}

async function openTerminal(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.goto("/");
  await expect(page.locator(".dashboard-grid")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".truth-ribbon")).toBeVisible();
}

for (const [label, width, height, minCoverage] of [
  ["authority 1440x1000", 1440, 1000, 86],
  ["secondary 1280x900", 1280, 900, 84],
] as const) {
  test(`shell 协调带几何 — ${label}`, async ({ page }) => {
    await openTerminal(page, width, height);
    const { bands, viewportHeight } = await readBands(page);

    for (const name of ["commandBar", "ticker", "truthRibbon", "workspaceTabs"] as const) {
      expect
        .soft(bands[name], `${name} 带高/带位必须符合 design.md:26-33`)
        .toMatchObject(EXPECTED_BANDS[name]);
    }

    expect.soft(bands.statusFooter.h, "footer 必须是 22px").toBe(FOOTER_H);
    expect.soft(bands.statusFooter.y, "footer 必须贴视口底").toBe(viewportHeight - FOOTER_H);

    expect.soft(bands.workspace.y, "workspace 顶部 = 40+24+24+28").toBe(CHROME_TOP);
    expect
      .soft(bands.workspace.h, "workspace 必须吃满 chrome 与 footer 之间")
      .toBe(viewportHeight - CHROME_TOP - FOOTER_H);

    const coverage = ((viewportHeight - CHROME_TOP - FOOTER_H) / viewportHeight) * 100;
    expect(
      coverage,
      `workspace 覆盖率必须 >= ${minCoverage}% (design.md:17)`,
    ).toBeGreaterThanOrEqual(minCoverage);
  });

  test(`shell 带内无静默竖向裁切 — ${label}`, async ({ page }) => {
    await openTerminal(page, width, height);
    const { bands } = await readBands(page);

    // design.md:157：文本 chrome 要重排，不许 page overlap 或静默裁切。
    // 带内控件超出带高就是静默裁切——横向溢出必须走显式滚动而不是 hidden。
    for (const name of [
      "commandBar",
      "ticker",
      "truthRibbon",
      "workspaceTabs",
      "statusFooter",
    ] as const) {
      const band = bands[name];
      expect
        .soft(band.deepestChildBottom, `${name} 带内控件超出带高 ${band.h}px，属静默竖向裁切`)
        .toBeLessThanOrEqual(band.h);
      expect.soft(band.overflowX, `${name} 横向溢出必须是显式滚动，不能 hidden`).not.toBe("hidden");
    }
  });
}

for (const [label, width, height] of [
  ["authority 1440x1000", 1440, 1000],
  ["secondary 1280x900", 1280, 900],
] as const) {
  test(`clean-default 首屏落在主图行 — ${label}`, async ({ page }) => {
    // design-pipeline evidence-2026-09-12：每个 PanelContainer 首次 mount 就 focus()
    // 自己的 tab，14 个容器依次抢焦点把 .terminal-main 滚到最底行，首屏看不到 K 线。
    // 显式清 localStorage：契约是"默认工作区"，不依赖 Playwright context 隔离策略。
    await page.addInitScript(() => localStorage.clear());
    await openTerminal(page, width, height);
    // 让所有容器的 mount effect 与 TV iframe 初始化都跑完再读
    await page.waitForTimeout(1500);
    const { scrollTop, chartTop, workspaceTop, focusedIsTab } = await page.evaluate(() => {
      const main = document.querySelector(".terminal-main")!;
      const chart = [...document.querySelectorAll(".grid-panel")].find((el) =>
        el.querySelector('[role="tab"]')?.textContent?.includes("TV终端"),
      );
      if (!chart) throw new Error("默认工作区缺少 TV 终端容器");
      return {
        scrollTop: main.scrollTop,
        chartTop: Math.round(chart.getBoundingClientRect().top),
        workspaceTop: Math.round(main.getBoundingClientRect().top),
        focusedIsTab: document.activeElement?.getAttribute("role") === "tab",
      };
    });
    expect(scrollTop).toBe(0);
    expect(chartTop).toBe(workspaceTop);
    expect(focusedIsTab).toBe(false);
  });
}

test("truth ribbon 合并三个行为归属且不丢安全/溯源字段", async ({ page }) => {
  await openTerminal(page, 1440, 1000);

  // design.md:37 — ReplayControlBar / HistoricalReplayBar / MarketCaseRibbon
  // 渲染为一条 ribbon，但不得删除任何字段。
  const ribbon = page.locator(".truth-ribbon");
  await expect(ribbon.locator(".kd-replay-enter")).toHaveCount(1);
  await expect(ribbon.locator(".hr-bar")).toHaveCount(1);
  await expect(ribbon.locator(".kd-case-ribbon")).toHaveCount(1);

  const text = (await ribbon.innerText()).replace(/\s+/g, " ");
  for (const field of ["CASE", "SYMBOL", "VENUE", "RANGE", "SOURCE", "EVIDENCE"]) {
    expect(text, `truth ribbon 丢了字段 ${field}`).toContain(field);
  }
});

type PanelRect = { x: number; y: number; w: number; h: number };

async function readWorkspaceGrid(page: Page) {
  return page.evaluate(() => {
    const grid = document.querySelector(".dashboard-grid");
    if (!grid) throw new Error("dashboard-grid 缺失");
    const gridRect = grid.getBoundingClientRect();
    const panels = [...grid.querySelectorAll<HTMLElement>(".grid-panel")].map((el) => {
      const r = el.getBoundingClientRect();
      return {
        x: Math.round(r.x - gridRect.x),
        y: Math.round(r.y - gridRect.y),
        w: Math.round(r.width),
        h: Math.round(r.height),
      };
    });
    const inner = grid.querySelector<HTMLElement>(".grid-panel .panel");
    const innerStyle = inner ? getComputedStyle(inner) : null;
    return {
      gridWidth: Math.round(gridRect.width),
      panels,
      dockedRadius: innerStyle?.borderTopLeftRadius ?? null,
      dockedBorderWidth: innerStyle?.borderTopWidth ?? null,
    };
  });
}

/** 同一维度上相邻边之间的缝隙集合（只看 <= 8px 的近邻，远处的空位不是缝）。 */
function seamGaps(rects: PanelRect[], axis: "x" | "y"): number[] {
  const [pos, size, crossPos, crossSize] =
    axis === "x" ? (["x", "w", "y", "h"] as const) : (["y", "h", "x", "w"] as const);
  const gaps: number[] = [];
  for (const a of rects) {
    for (const b of rects) {
      if (a === b) continue;
      const overlaps =
        a[crossPos] < b[crossPos] + b[crossSize] && b[crossPos] < a[crossPos] + a[crossSize];
      if (!overlaps) continue;
      const gap = b[pos] - (a[pos] + a[size]);
      if (gap >= 0 && gap <= 8) gaps.push(gap);
    }
  }
  return [...new Set(gaps)];
}

/**
 * workspace-baseline/v2 seam grid 契约（tasks.md:27；DESIGN.md「Workspace visual baseline is
 * versioned」+ design.md:40-43）。把 margin/containerPadding 改回 8px gutter、给停靠面板加回
 * 自带边框（相邻处变 2px 双线）、或把纵向节距挪离 34px，都会让用例红。
 */
test("workspace seam grid — 无外缘 gutter、1px 共用缝、停靠面板无自带边框", async ({ page }) => {
  await openTerminal(page, 1440, 1000);
  await expect(page.locator(".grid-panel").first()).toBeVisible();

  const { gridWidth, panels, dockedRadius, dockedBorderWidth } = await readWorkspaceGrid(page);
  expect(panels.length, "需要至少两个停靠容器才能验证缝").toBeGreaterThan(1);

  // 无外缘 gutter：左/顶贴 0，右缘吃满工作区宽度（design.md:41）
  expect.soft(Math.min(...panels.map((p) => p.x)), "左缘不得有 gutter").toBe(0);
  expect.soft(Math.min(...panels.map((p) => p.y)), "顶缘不得有 gutter").toBe(0);
  expect
    .soft(Math.max(...panels.map((p) => p.x + p.w)), "右缘必须吃满工作区宽度")
    .toBeGreaterThanOrEqual(gridWidth - 1);

  // 唯一结构缝 = 1px（design.md:59）
  expect.soft(seamGaps(panels, "x"), "横向相邻只允许 1px 缝").toEqual([1]);
  expect.soft(seamGaps(panels, "y"), "纵向相邻只允许 1px 缝").toEqual([1]);

  // 纵向节距 34px = 33px 行体 + 1px 缝：面板高度必须落在 34n-1
  for (const p of panels) {
    expect.soft((p.h + 1) % 34, `面板高度 ${p.h} 必须是 34n-1（33px 行体 + 1px 缝）`).toBe(0);
  }

  // 停靠态半径 0、无自带边框（缝归工作区底色，design.md:45）
  expect.soft(dockedRadius, "停靠半径必须为 0px").toBe("0px");
  expect.soft(dockedBorderWidth, "停靠面板不得自带边框，否则相邻处变 2px 双线").toBe("0px");
});

/**
 * 单一 28px 容器头契约（tasks.md:28 / design.md:43,212）。
 *
 * 判据：每个停靠容器只有一行 header、锁定 28px、tablist 只拥有 tab 本身、
 * region 的 aria-labelledby 指向真实存在的标题节点、且面板独有的状态/溯源/设置
 * （D-001 要求恒可见的 fixture 徽章在内）确实落在这一行里且没被静默裁切。
 */
test("容器头 — 单一 28px 行、tablist 纯净、面板状态/溯源不丢不裁", async ({ page }) => {
  await openTerminal(page, 1440, 1000);
  await expect(page.locator(".grid-panel").first()).toBeVisible();

  const audit = await page.evaluate(() => {
    const containers = [...document.querySelectorAll<HTMLElement>(".grid-panel .panel-container")];
    return containers.map((container) => {
      const headers = container.querySelectorAll(":scope > .pc-header");
      const header = headers[0] as HTMLElement | undefined;
      const headerRect = header?.getBoundingClientRect();
      const tablist = container.querySelector('[role="tablist"]');
      const region = container.querySelector('[role="region"][aria-labelledby]');
      const labelledBy = region?.getAttribute("aria-labelledby") ?? null;
      const slot = container.querySelector<HTMLElement>(".pc-header-slot");
      // 失败时要能直接读出是哪个元素撑高的，不能只给一个数字——上次定位这 3px
      // 溢出多花了一轮 dev server。
      const headerBottom = headerRect ? Math.round(headerRect.y + headerRect.height) : null;
      const slotOverflowers = slot
        ? [...slot.querySelectorAll<HTMLElement>("*")]
            .map((el) => {
              const r = el.getBoundingClientRect();
              return {
                el: `${el.tagName}.${el.className}`,
                height: Math.round(r.height),
                bottom: Math.round(r.y + r.height),
              };
            })
            .filter((m) => headerBottom != null && m.bottom > headerBottom)
        : [];
      return {
        headerCount: headers.length,
        // 旧的第二行身份/动作 chrome：停靠态必须为 0（design.md:212 rejected）
        legacyHeaderCount: container.querySelectorAll(".panel-header").length,
        headerHeight: headerRect ? Math.round(headerRect.height) : null,
        headerBottom,
        nonTabTablistChildren: tablist
          ? [...tablist.children].filter((el) => el.getAttribute("role") !== "tab").length
          : null,
        labelResolves: labelledBy != null && document.getElementById(labelledBy) != null,
        slotText: slot ? slot.innerText.replace(/\s+/g, " ").trim() : null,
        slotOverflowers,
        slotOverflowX: slot ? getComputedStyle(slot).overflowX : null,
      };
    });
  });

  expect(audit.length, "需要至少一个停靠容器").toBeGreaterThan(0);

  for (const [index, c] of audit.entries()) {
    expect.soft(c.headerCount, `容器 ${index} 必须恰好一行 pc-header`).toBe(1);
    expect.soft(c.legacyHeaderCount, `容器 ${index} 不得再有第二行 panel-header`).toBe(0);
    expect.soft(c.headerHeight, `容器 ${index} 容器头必须是 28px`).toBe(28);
    expect.soft(c.nonTabTablistChildren, `容器 ${index} 的 tablist 只能直接拥有 tab`).toBe(0);
    expect
      .soft(c.labelResolves, `容器 ${index} 的 region aria-labelledby 必须指向真实节点`)
      .toBe(true);
    expect
      .soft(c.slotOverflowX, `容器 ${index} 的溯源区溢出必须显式滚动，不能 hidden`)
      .not.toBe("hidden");
    expect
      .soft(
        c.slotOverflowers,
        `容器 ${index} 头底 ${c.headerBottom}，仍有 ${c.slotOverflowers.length} 个元素超出（竖向裁切）`,
      )
      .toHaveLength(0);
  }

  // D-001：fixture / 数据源身份不得因为合并 header 而消失
  const slotTexts = audit.map((c) => c.slotText ?? "").join(" | ");
  expect(slotTexts, `容器头里读不到任何数据源身份：${slotTexts}`).toMatch(/FIXTURE|SYNTHETIC|LANE/);
});
