#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# CI 的一步：照常跑命令、照常打日志；失败时把输出的最后 40 行写成一条 GitHub 注释（::error::）。
# 注释能用 checks 接口读到，不用下载整份日志；会话里读不到 Actions 日志时，靠它知道挂在哪一行。
# 用法：bash scripts/ci/annotate.sh <命令> [参数…]
set -uo pipefail
log=$(mktemp)
"$@" 2>&1 | tee "$log"
status=${PIPESTATUS[0]}
if [ "$status" -ne 0 ]; then
  # 去掉颜色转义；注释里换行写成 %0A，百分号写成 %25（GitHub 工作流命令的转义规则）。
  body=$(tail -n 40 "$log" | sed -e 's/\x1b\[[0-9;]*[A-Za-z]//g' -e 's/%/%25/g' | awk 'BEGIN { ORS = "%0A" } { print }')
  echo "::error title=$* 失败（输出的最后 40 行）::$body"
fi
rm -f "$log"
exit "$status"
