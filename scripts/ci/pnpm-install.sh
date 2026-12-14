#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# 装依赖：先走工作流给的源（自托管 runner 上是 npmmirror），失败就换官方源再装一次。
# 来由：2026-12-06 至 12-13 的 CI 门禁失败里，ERR_PNPM_TARBALL_HTTP_STATUS（npmmirror 缺包或截断，如 @chartgpu/chartgpu、@web3icons/react）占 12 个失败运行里的 8 个，#1982。
set -uo pipefail
pnpm install --frozen-lockfile && exit 0
echo "::warning::按工作流给的源装依赖失败，改用 https://registry.npmjs.org 重试一次"
pnpm_config_registry=https://registry.npmjs.org exec pnpm install --frozen-lockfile
