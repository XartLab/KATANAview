#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# 每个市场独立容器。市场和执行分析各 200 秒，构建、开户和上传不占探索时间。
set -euo pipefail
symbols=(004998 SIM1 SIM3 TALOS)
if (($#)); then
  case $1 in 004998|SIM1|SIM3|TALOS) symbols=("$1") ;; *) exit 2 ;; esac
fi
replay=()
if (($# == 2)); then
  [[ -f $2 && $2 = /* ]]
  replay=(-v "$2:/replay.bin:ro")
fi
E2E_APP_PORT=5341 node scripts/e2e-build.mjs app
mkdir -p test-results
out=$(mktemp -d "$PWD/test-results/bombadil.XXXXXXXX")
mounts=()
for path in node_modules packages scripts/service-handoff-plugin.ts specs/ui e2e package.json; do
  mounts+=(-v "$PWD/$path:/work/$path:ro")
done
status=0
for symbol in "${symbols[@]}"; do
  docker run --rm -i --network none --shm-size=1g -w /work "${mounts[@]}" "${replay[@]}" \
    -v "$out:/results" mcr.microsoft.com/playwright:v1.66.1-noble bash -s -- "$symbol" "${BOMBADIL_TIME:-200s}" <<'RUN' && ok=true || ok=false
set -euo pipefail
export HOME=$(mktemp -d) KATANA_DATA_DIR=$(mktemp -d) KATANA_SERVICE_HANDOFF=$(mktemp -d)/service.json
export KATANA_SERVICE_ORIGINS=http://127.0.0.1:5341

export CHROME=$(node -p "require('@playwright/test').chromium.executablePath()")
printf '%s\n' '#!/bin/sh' 'exec "$CHROME" --accept-lang=zh-CN "$@"' > /usr/local/bin/google-chrome
chmod +x /usr/local/bin/google-chrome
export PATH="$PWD/node_modules/.bin:$PATH"
mkdir /tmp/app
cp -a "$PWD/node_modules/.cache/katana-e2e/app/." /tmp/app/
node --experimental-strip-types specs/ui/service.mjs "$1" &
node --experimental-strip-types --input-type=module -e '
  import { preview } from "vite-plus"
  import { serviceHandoffPlugin } from "./scripts/service-handoff-plugin.ts"
  await preview({ configFile: false, envDir: false, plugins: [serviceHandoffPlugin()],
    build: { outDir: "/tmp/app" }, preview: { host: "127.0.0.1", port: 5341, strictPort: true } })
' &
# 沿用 Playwright 的五分钟启动预算。
curl -fsS --retry 300 --retry-all-errors --retry-delay 1 --retry-max-time 300 "$KATANA_SERVICE_ORIGINS/__katana/service" -o /dev/null
timeout 120s node --experimental-strip-types e2e/bombadil-start.ts "$1" "/tmp/app/$1.html" 2>&1 | tee "/results/$1.start.log"
touch "/results/$1.ready"
mode=(--time-limit "$2")
if [[ -f /replay.bin ]]; then mode=(--reproduce /replay.bin); fi
# 使用仓库锁定版本的 Chrome 本机网络授权默认值，保留独立的 loopback-network。
# 每个容器只有回环网卡，运行期间不访问外部网络。
bombadil browser test --headless --no-sandbox \
  --instrument-javascript inline --width 1600 --height 900 "${mode[@]}" --output-path "/results/$1.bin" \
  "$KATANA_SERVICE_ORIGINS/$1.html" specs/ui/properties.ts 2>&1 | tee "/results/$1.log"
# 记录动作数量，便于发现切换面板后只剩等待的轨迹。
clicks=$(grep -c ' Clicking ' "/results/$1.log" || true)
printf '%s: %d clicks\n' "$1" "$clicks" | tee -a "/results/$1.log"
(( clicks > 0 ))
RUN
  result='启动失败'
  if [[ -f "$out/$symbol.ready" ]]; then
    result='探索失败'
    if [[ "$ok" == true ]]; then result='通过'; fi
  fi
  if [[ "$ok" != true ]]; then status=1; fi
  printf '%s %s\n' "$symbol" "$result" | tee -a "$out/summary.txt"
done
exit "$status"
