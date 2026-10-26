#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# 密钥扫描（#769）：下载钉死版本的 gitleaks，校验 sha256，扫当前仓库的 git 历史（规则与放行见根目录 .gitleaks.toml）。
# 校验值抄自 gitleaks 发布页的 gitleaks_8.30.1_checksums.txt（2026-10-24 下载并核对）。
#
# CI 的密钥扫描分两道（#1226；#1222 是起因：一个未合分支里的公开令牌让 main 和所有 PR 一起红）：
# - 门禁（ci.yml，拦合并）：只扫这次要合进来的提交。CI 里设环境变量 GITLEAKS_LOG_OPTS 成提交范围
#   （PR 是 origin/<base>..HEAD，推到 main 是 <推送前>..<推送后>），原样交给 gitleaks 的 --log-opts（即 git log 的参数）。
#   别人分支里的东西不该让无关的 PR 变红。
# - 全分支扫描（secret-scan.yml，不拦合并，每天一次）：不设 GITLEAKS_LOG_OPTS，扫 git log --all，即每个分支、每个标签的全部历史。
#   推到 GitHub 的分支就算没合，里面的真密钥也已经泄露，要有人知道；有命中就开 issue 报出来。
# 本地直接跑 bash scripts/ci/gitleaks.sh 不带环境变量：照旧扫全部历史（需要完整克隆，浅克隆只扫得到最新一个提交）。
# 额外的参数原样交给 gitleaks git；不给参数时扫当前目录（.）。
set -euo pipefail
version=8.30.1
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) asset=linux_x64.tar.gz sum=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb ;;
  Linux-aarch64) asset=linux_arm64.tar.gz sum=e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080 ;;
  Darwin-arm64) asset=darwin_arm64.tar.gz sum=b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5 ;;
  Darwin-x86_64) asset=darwin_x64.tar.gz sum=dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709 ;;
  MINGW*-x86_64 | MSYS*-x86_64) asset=windows_x64.zip sum=d29144deff3a68aa93ced33dddf84b7fdc26070add4aa0f4513094c8332afc4e ;;
  *) echo "gitleaks.sh: 不认识的平台 $(uname -s)-$(uname -m)" >&2 && exit 2 ;;
esac
dir="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/gitleaks-$version"
bin="$dir/gitleaks"
[ "${asset##*.}" = zip ] && bin="$bin.exe"
if [ ! -x "$bin" ]; then
  mkdir -p "$dir"
  file="$dir/gitleaks_${version}_$asset"
  curl -fsSL --retry 3 -o "$file" "https://github.com/gitleaks/gitleaks/releases/download/v$version/gitleaks_${version}_$asset"
  actual=$( (sha256sum "$file" 2>/dev/null || shasum -a 256 "$file") | cut -d' ' -f1)
  if [ "$actual" != "$sum" ]; then
    echo "gitleaks.sh: sha256 对不上（期望 $sum，实际 $actual）" >&2
    rm -f "$file"
    exit 2
  fi
  case "$asset" in
    *.zip) unzip -oq "$file" gitleaks.exe -d "$dir" ;;
    *) tar -xzf "$file" -C "$dir" gitleaks ;;
  esac
fi
[ $# -eq 0 ] && set -- .
# 不设时 gitleaks 默认 git log --all（全部历史）；设了就只扫这个范围。
[ -n "${GITLEAKS_LOG_OPTS:-}" ] && set -- --log-opts="$GITLEAKS_LOG_OPTS" "$@"
exec "$bin" git --redact --no-banner "$@"
