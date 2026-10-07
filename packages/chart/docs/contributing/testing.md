# 测试

- **先补测试再改行为。** 交付前 `pnpm test`、`pnpm typecheck`、`pnpm e2e` 都要过（命令见 [环境](setup.md)）。
- **单元测试**（Vitest，Node）：纯计算（几何、刻度、价格轴、滚轮换算、极值、指标）直接测；画法用「记录型画布」（只记调用不画像素）测画了什么。
- **浏览器测试**（Playwright，`e2e/`）：
  - `sizing`：1 / 1.25 / 1.5 / 1.75 / 2 倍下画布底图等于设备像素；
  - `visual`：截图对比，1 / 1.75 / 2 倍；基线存在 `e2e/__screenshots__/`，在 Playwright 官方镜像里生成与比对（见 [环境](setup.md)）；
    有意改外观时重生成基线，逐张看过再提交；
  - `interaction`：滚轮 / 捏合 / 真 Ctrl、横滑、拖动包络、回到最新、看历史时来新 K 线；
  - `api`：坐标与范围接口、事件、可画层、价格线；
  - `heatmap`：热力图 GPU 层（测试台 `e2e/harness/heatmap.html`），喂一组已知的挂单量（`heatmap-scene.ts`，不是行情），
    读像素核对颜色映射、底色与气泡；`visual` 里另有一张它的截图。
- 行为测试要能分辨对错：新加的测试临时把对应功能关掉，确认它会失败（拖动包络测试就是这样校准阈值的）。
- 测试数据只用录下的真实行情（`e2e/fixtures/`，标明来源与录制时间），只在测试里用；产品里不画任何样本数据。

## 记录型画布

画法的单测不画像素，用一个只记调用的假画布（Proxy）记下 `fill`、`stroke`、`fillText` 等调用与当时的颜色，再断言画了什么、
画在哪、用什么颜色。例子见 `src/render/render.test.ts` 与 `src/primitives/price-line.test.ts`。
