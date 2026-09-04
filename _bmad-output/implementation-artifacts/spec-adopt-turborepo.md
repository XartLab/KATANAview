---
title: '接入 Turborepo 编排前端 workspace 任务'
type: 'chore'
created: '2026-09-02'
status: 'done'
baseline_commit: 'd3b8b207edd5fae35e985981aed3f3b0b76fcf1f'
context:
  - 'CONTEXT.md'
  - 'AGENTS.md'
  - 'docs/DEVELOPMENT_PIPELINE.md'
---

<frozen-after-approval reason="人类确认的 Turborepo 接入范围；未经重新协商不得扩大或缩小">

## Intent

**Problem:** KATANAview 的 pnpm workspace 已包含 Next.js 根应用和多个 TypeScript 包，但任务入口仍由根 package.json 直接执行，无法按 workspace 依赖关系并行调度或缓存。

**Approach:** 引入 Turborepo 作为 JavaScript/TypeScript workspace 的任务编排层，保留 pnpm 作为包管理器、Cargo 作为 Rust workspace 管理器，并保持 TradingView vendor 同步在根级 pre-task 中执行。

## Boundaries & Constraints

**Always:** 只让 Turborepo 管理 pnpm workspace 中的 JavaScript/TypeScript 任务；根脚本通过 `turbo run ...` 委托；workspace 包只补齐已有能力对应的 `build`、`test`、`lint`、`typecheck` 脚本；构建输出声明为缓存输出；开发任务禁用缓存并标记持久任务；vendor 同步继续由根级 `predev`/`prebuild` 执行；Cargo 配置、Rust 脚本和 Rust 依赖图保持不变。

**Never:** 不迁移或替换 pnpm；不把 Cargo workspace 改成 Turborepo workspace；不新增虚假的测试、lint 或构建实现；不把 TradingView vendor bundle 纳入许可范围之外的打包流程；不在本次工作中拆分前端包或重构应用边界。

## I/O & Edge-Case Matrix

| 场景 | 输入 / 状态 | 预期输出 / 行为 | 错误处理 |
|----------|--------------|---------------------------|----------------|
| 任务图验证 | 根目录执行 `pnpm exec turbo run build typecheck test` | Turbo 发现根应用与 `packages/*` 中实际存在的任务，并按依赖顺序执行，不因缺少可选脚本失败 | 首次发现某任务缺少脚本时只补该包真实存在的能力，禁止空实现 |
| 根级生命周期 | 执行 `pnpm dev` 或 `pnpm build` | 先执行现有根级 vendor 同步，再由根脚本委托 Turbo | vendor 同步失败时保留原失败状态，不启动后续任务 |
| Rust workspace | 执行 Cargo 命令 | 仍由 Cargo 解析、构建和测试 `crates/*` | Turborepo 不接管 Rust 依赖或配置 |

</frozen-after-approval>

## Code Map

- `package.json:5-16` -- 根级 dev/build/test/lint 脚本和 vendor `predev`/`prebuild` 生命周期；根脚本迁移入口。
- `pnpm-workspace.yaml:1-3` -- 当前 pnpm workspace 范围，仅包含 `packages/*`；保持不变。
- `packages/ofc/package.json:16-18` -- `@katana/ofc` 目前只有真实的 `typecheck` 任务，不新增伪任务。
- `packages/tv-chart/package.json:16-20` -- `@katana/terminal` 目前有真实的 `build`、`typecheck`、`copy-assets` 任务；无 test/lint 时保持缺省。
- `next.config.mjs:8-16` -- 根应用对 workspace 包的转译和 Turbopack 规则；不改变 Next 运行时边界。
- `Cargo.toml:1-35` -- Rust workspace 权威配置；只读证据，禁止迁移。
- `pnpm-lock.yaml` -- 依赖锁文件；添加 `turbo` 后由 pnpm 更新对应锁定记录。
- `https://github.com/vercel/turborepo` -- 官方文档确认 `turbo.json` 任务、`dependsOn`、`outputs`、`cache` 和 `persistent` 语义。

## Tasks & Acceptance

**Execution:**
- [x] `package.json`、`pnpm-lock.yaml` -- 添加 `turbo` 开发依赖并锁定版本 -- 让 pnpm 保持唯一 JavaScript 包管理入口。
- [x] `turbo.json` -- 声明 build/typecheck/test/lint/dev 任务及缓存、依赖和输出 -- 让 Turbo 能安全编排真实 workspace 脚本。
- [x] `packages/ofc/package.json`、`packages/tv-chart/package.json` -- 仅为实际存在的任务保持或补齐标准脚本 -- 避免 Turbo 因任务接口不一致而误报或执行空实现。
- [x] `package.json` -- 将根 dev/build/test/lint/typecheck 委托给 Turbo，保留 `predev`/`prebuild` -- 保持 vendor 同步和根级用户入口。
- [x] `pnpm-workspace.yaml`、`Cargo.toml` -- 保持现有内容不变 -- 明确 pnpm/Cargo 管理边界。

**Acceptance Criteria:**
- Given 根目录安装依赖完成，when 执行 `pnpm exec turbo run build typecheck test`，then Turbo 成功解析任务图并只执行各包声明的真实脚本。
- Given 用户执行 `pnpm build` 或 `pnpm dev`，when 根级生命周期启动，then vendor 同步先于 Turbo 任务且只从根级触发。
- Given 用户执行 Rust 的 Cargo workspace 命令，when Cargo 解析 workspace，then Rust 依赖、构建和测试流程与本次改动前一致。
- Given `packages/ofc` 没有 build/test/lint 脚本，when Turbo 执行对应任务，then 不要求该包运行不存在的空任务。

## Design Notes

Turbo 任务名采用官方当前 `tasks` 配置格式。`build` 使用 `^build` 先构建依赖包；`test` 依赖本包 build；`dev` 设置 `cache: false` 与 `persistent: true`。根级 `predev`/`prebuild` 保留 pnpm lifecycle 语义，因此直接运行 `pnpm exec turbo ...` 只验证任务图，不额外触发 lifecycle。

## Verification

**Commands:**
- `pnpm install --lockfile-only` -- expected: `turbo` 写入 pnpm 锁文件且 workspace 解析成功。
- `pnpm exec turbo run build typecheck test` -- expected: 任务图解析成功，真实任务执行完成。
- `pnpm exec tsc --noEmit` -- expected: 根应用类型检查通过。

## Review Triage Log

- **dismissed** -- 审查指出 `dev` 的 `persistent` 任务可能阻塞 `next dev`；当前两个 workspace 包均未声明 `dev` 脚本，且实际 `pnpm dev` 已观察到 vendor 同步、Turbo 无任务退出和 Next.js 成功启动，因此没有当前可验证后果。
- **dismissed** -- 审查指出 `build.outputs` 为空会失去缓存；当前唯一 workspace build 脚本是 `tsc --noEmit`，不产生构建文件，且二次任务图验证已出现 Turbo cache hit；声明虚构输出反而会产生错误缓存语义。
- **dismissed** -- 审查指出配置缺少专门自动化测试；本变更是 package scripts、JSON 和锁文件的编排配置，已运行指定任务图、根类型检查、根测试、带临时认证密钥的生产构建、开发启动和 Cargo metadata 解析，覆盖了规格矩阵。
- **defer** -- 盲审与边界审查中涉及面板发现、保存视图、绘图、回放、DOM 信号、深度更新、无关 Vite 改写和既有 UI 测试覆盖的 findings 均不由本 Turborepo 变更引入，留给各自功能规格处理。
- **defer** -- 审查指出 `pnpm-workspace.yaml` 相对基线存在差异；该差异属于本工作区既有未提交改动，本次未修改该文件，不能归因于 Turborepo 接入。

## Suggested Review Order

**任务入口**

- 根脚本先保留 vendor 生命周期，再委托 Turbo 与 Next.js。
  [`package.json:7`](../../package.json#L7)

- pnpm packageManager 声明让 Turbo 在当前 pnpm 版本下解析 workspace。
  [`package.json:5`](../../package.json#L5)

**任务图**

- build 依赖关系与无产物缓存语义匹配现有 workspace 脚本。
  [`turbo.json:4`](../../turbo.json#L4)

- typecheck、test、lint 和 dev 的任务边界集中定义。
  [`turbo.json:8`](../../turbo.json#L8)

**依赖与边界**

- Turbo 仅作为开发依赖接入，pnpm workspace 范围保持不变。
  [`package.json:56`](../../package.json#L56)

- Rust workspace 仍由 Cargo 负责。
  [`Cargo.toml:1`](../../Cargo.toml#L1)
