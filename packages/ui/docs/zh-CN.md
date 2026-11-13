# @katanaview/ui（中文说明）

> 对外的英文说明在 [README.md](../README.md)。本文是内部说明，写给在 KATANAview 里开发这个包的人：下面的命令、门禁、决策记录都指 KATANAview 仓库（本目录是它的 `packages/ui`，也同步成镜像仓库 XartLab/KatanaUI）。

KatanaConsole 自建的组件框架（KATANAview 的决策记录 0049）：Radix 做行为底座，shadcn 的代码做起步，Tailwind v4 写样式，颜色、字体、间距、动效全部取自 `tokens.json` 生成的 token。
私有包，AGPL-3.0-only；`src/primitives/` 里的文件是 shadcn/ui 的衍生（MIT，文件头写着）；我们自己写的件在 `src/katana/`（AGPL）。不依赖应用代码，也不依赖别的 `@katanaview/*` 包。

## 分层

```
tokens → theme → lib → primitives → katana → patterns
```

只许往左依赖（`.dependency-cruiser.cjs` 的 `ui-*` 规则）。

| 层 | 目录 | 放什么 |
| --- | --- | --- |
| tokens | `src/tokens/` | `tokens.css`（`node scripts/sync-tokens.mjs` 从 `design/tokens.json` 生成，不手改）、`motion.tokens.json`（三条弹簧） |
| theme | `src/theme/` | `theme.css`：Tailwind v4 的 `@theme inline` 把 token 接成工具类；`motion.css`：入场、退场的关键帧与 `data-state` 动效 |
| lib | `src/lib/` | `cn`（`clsx` + `tailwind-merge`，认得 `k-text-*` 字号档）、`focus`（焦点环类）、`motion`（弹簧参数） |
| primitives | `src/primitives/` | 无业务的基础件：button（含 `icon` 变体）、input、select、toggle-group、slider、checkbox、switch、tooltip、popover、dialog、dropdown-menu、context-menu、tabs、accordion |
| katana | `src/katana/` | KATANA 自有的件（见下）：led、lcd、dot-matrix、rolling-text、badge、kbd、number-input、date-time-input、skeleton 与加载态、password-input、delete-button、notification-bell、status-icon、ai-status、matrix-orb、step-player、theme-selector、code-block、web-search、task-list、duration-picker（后十二件交互学自 rare-ui，实现原创，文件头写明）；可以用 primitives，不是 shadcn 的衍生，所以单放一处（`scripts/check-license.mjs` 把 `primitives/` 整个当 MIT） |
| patterns | `src/patterns/` | 由基础件组出来的固定搭法：multi-select（弹层加勾选） |

### KATANA 自有件（#1860）

读数与状态灯这类件是我们自己的，不是 shadcn 起步的，原来在应用的 `src/ui/`：Led、Lcd、DotMatrix、RollingText、BadgeGroup、Kbd、NumberInput、DateTimeInput、Skeleton 与 Loading、LoadingBoundary、LoadingView。
样子照组件卡，没改：规则是 `src/theme/` 下的普通 CSS（`led.css`、`lcd.css`、`kbd.css`、`badge.css`、`rolling-text.css`、`number-input.css`、`date-time.css`、`loading.css`），类名 `k-*` 原样保留，应用里按这些类写的覆盖规则照旧生效。
文字一律由调用方传（`label`、`LoadingTexts`、`DateTimeLabels`），包里没有中文；跟应用耦合的部分（徽标从市场包来、快捷键按平台拆块、文字按界面语言翻）留在 `src/ui/` 的适配层，调用处不用改。

## 应用怎么用

只从三个出口引：

```ts
import { Button, Switch } from '@katanaview/ui' // 组件
import '@katanaview/ui/tokens.css' // token，先引
import '@katanaview/ui/ui.css' // Tailwind 主题与动效，最后引
import { snappy } from '@katanaview/ui/motion' // 弹簧参数（motion/react 用）
```

`ui.css` 要最后引：Tailwind 的工具类不放进 `@layer`，同样的选择器权重下靠引入次序压过应用里的旧样式。没有 preflight，不改应用已有的基础样式。
应用里不要用与 Tailwind 工具类同名的类名（`.flex`、`.hidden`、`.border`、`.container` 这类）：工具类不在 `@layer` 里，同名的应用类会被它压住或压住它。
应用自己的组件想用 Tailwind 类，要在应用的 CSS 里为那些文件加 `@source`（目前没有这种用法）。

## 添加一个组件

```
pnpm --filter @katanaview/ui exec shadcn add <component>
```

`shadcn` 命令行钉在 4.22.2，配置在本目录的 `components.json`（文件落到 `src/primitives/`，`cn` 用 `src/lib/cn`）。生成之后要做：

1. 文件头补上 MIT 与出处，格式照现有文件（`scripts/check-license.mjs` 查）。
2. 尺寸、圆角、颜色、动效改成我们的：取 token，不写色值；字号用 `k-text-*`；焦点环用 `lib/focus`；动效写进 `theme/motion.css`，缓动取 `--ease-snappy` 等。
3. 文案不写死在组件里（需要的文字由调用方传，比如 Dialog 的 `closeLabel`），包里不出现中文。
4. 在 `src/index.ts` 导出；在文档站加它的页（见下一节）；在 `e2e/ui-gallery.spec.ts` 加断言用户看得见的行为。
5. 文件名保持 shadcn 的短横线小写（`dropdown-menu.tsx`），这是 `scripts/check-components.mjs` 的例外：它只扫应用的 `src/`。

## 文档站

开发服务器（`pnpm dev:all`）与 e2e 测试台上有 `/ui-gallery.html`（根目录的 `vp preview` 没有）：组件文档站，版式照 kobra.systems 的组件页（2026-11-14 读，只取结构）。
左侧目录按类分组，右侧一个组件一页，地址 `#/<件名>`（直接打开、前进后退都行）；每页依次是实时预览（默认 Console，页头切 Graphite，`?theme=graphite` 直接以它打开）、属性表、组成、键盘操作。正式构建里没有。
悬停、按下、键盘焦点没法静态摆出来，用鼠标和 Tab 键去碰页上的件，`e2e/ui-gallery.spec.ts` 量它们的计算样式。

加一个件的文档页：在 `gallery/registry.ts` 的 `PAGES` 里加一项（说明、覆盖的出口名、属性表、组成、键盘），在 `gallery/pages/` 写它的演示、在 `gallery/demos.tsx` 登记。
`gallery/registry.test.tsx` 把页和 `src/index.ts` 的出口对账：每个导出的件都要有页，每页写的件都要存在。属性表是手写的，改了组件的属性要同步改它。

## 测试

- `pnpm --filter @katanaview/ui test`：纯逻辑（`cn`、弹簧参数）与基础件的服务端渲染结构。根目录的 `pnpm test` 包含它。
- `pnpm --filter @katanaview/ui typecheck`：根目录的 `pnpm typecheck` 包含它。
- 浏览器行为：`E2E_GROUP=panel E2E_DEV=1 pnpm exec playwright test e2e/ui-gallery.spec.ts --project dpr-1`。

## 单独成仓库（#1881）

本目录同步成镜像仓库 XartLab/KatanaUI（同步工作流在 #1866），split 出去之后本目录就是那个仓库的根，所以它自己带一整套工具链，不靠 KATANAview 的根目录：

- `package.json`：`dev`（起文档站）、`build:site`（文档站加 `r/`，地址前缀读 `SITE_BASE`）、`test`、`typecheck`、`check`；依赖都写死版本，与根目录一致；没有 `workspace:*`。
- `vite.config.ts`：Vite+ 的配置（构建、单测、格式化、代码检查）；`index.html` 是独立站点的入口（在 KATANAview 里文档站仍是根目录开发服务器的 `/ui-gallery.html`，用 `gallery/ui-gallery.html`，用法不变）。
- `tsconfig.json`：不再 extends 根目录的 `tsconfig.base.json`。
- `scripts/build-site.mjs`：`vp build`，再 `registry:build`，把 `r/` 拷进 `dist/r/`。
- `scripts/standalone.test.ts`：扫本目录的源码、配置、文档，出现越出包的 `../` 路径就红。
- `.github/workflows/pages.yml`：只在镜像仓库里生效（GitHub 不读子目录的 `.github`），push 到 main 时测试、构建并发布到 Pages。
- `README.md`（英文，对外）、`CONTRIBUTING.md`（英文）、本文件（中文，内部）。
- token：镜像仓库里 `src/tokens/tokens.css` 只读，改 token 去 KATANAview 的 `design/tokens.json`，再 `node scripts/sync-tokens.mjs`。
- `pnpm-lock.yaml` 是本包自己的锁（镜像里 `pnpm install --frozen-lockfile` 读它）：改了 `package.json` 的依赖后，在本目录跑 `pnpm install --lockfile-only --ignore-workspace` 并提交；根目录的 `pnpm lint:ui-lock`（`pnpm test` 里有）查它与 `package.json` 同步。根目录的安装不读它。

在 KATANAview 里改了 `package.json` 的依赖，要与根目录的版本保持一致；根目录的 `pnpm install` 照旧装这个包。
