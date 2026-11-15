#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-only
# KatanaConsole 的门禁，照 AGENTS.md「门禁」：bun run test、typecheck、build 一起过。
# e2e 由 config.json 的 path_checks 在改到 e2e/ 时追加。
set -euo pipefail
bun install --frozen-lockfile --prefer-offline
bun run test
bun run typecheck
bun run build
