#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# 密钥扫描（#769）：下载钉死版本的 gitleaks，校验 sha256，扫当前检出（HEAD）的全部 git 历史（规则与放行见根目录 .gitleaks.toml）。
# CI 的门禁里跑一次（checkout 要 fetch-depth: 0，不然只扫到最新一个提交）；本地也能直接跑：bash scripts/ci/gitleaks.sh
# 校验值抄自 gitleaks 发布页的 gitleaks_8.30.1_checksums.txt（2026-10-24 下载并核对）。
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
# 只扫当前检出的历史（HEAD，PR 上是合并提交，含 PR 自己的全部提交与 main）：gitleaks 不给 --log-opts 时扫 git log --all，
# CI 的 checkout 会把远端所有分支取下来，别的分支上的一处命中会让每个 PR 都红（2026-10-26 agent/629-a 上的一条就挡了全部 PR）。
exec "$bin" git --redact --no-banner --log-opts=HEAD "$@"
