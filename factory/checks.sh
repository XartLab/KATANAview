#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-only
# KatanaConsole 的门禁，照 AGENTS.md「门禁」：pnpm test、typecheck、build 一起过。
# e2e 由 config.json 的 path_checks 在改到 e2e/ 时追加。
set -euo pipefail
pnpm install --frozen-lockfile --prefer-offline
pnpm test
pnpm typecheck
pnpm build
