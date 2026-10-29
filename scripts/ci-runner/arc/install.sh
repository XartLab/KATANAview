#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# 在 WSL2 里装 k3s + GitHub 官方 ARC（Actions Runner Controller，runner scale set 模式），给 KatanaConsole 跑自托管 runner。
# #383 的 spike；做法、前提、验证、回退见 docs/contributing/ci-runner-arc.md。
#
# 在 WSL 发行版里以 root 跑：  sudo bash scripts/ci-runner/arc/install.sh [子命令] [选项]
# 子命令（默认 all）：
#   preflight   只做检查（系统、网络、令牌），什么都不装
#   k3s         装 k3s（钉版本、校验 sha256）
#   helm        装 helm（钉版本）
#   arc         装 ARC：controller + runner scale set
#   verify      看 controller / listener 是否在线，打印下一步
#   all         preflight → k3s → helm → arc → verify
#   status      打印当前状态（不改任何东西）
#   uninstall   卸载 ARC 和 k3s（先卸 scale set，GitHub 上的注册才会被清掉）
#
# 选项（也可以用同名环境变量，选项优先）：
#   --repo-url URL            必填。runner 注册到哪：https://github.com/<owner>/<repo>
#   --scale-set-name NAME     scale set 名（默认 katana-arc，最长 45 字符）；不给 --labels 时它是工作流 runs-on 唯一能写的值
#   --labels A,B              scale set 另外带的标签，逗号分隔（ARC 0.14 起支持），例如 katana,docker。CI 按标签派活，池子打上与
#                             其他 runner 相同的能力标签，任务就不认死某个池（ci.yml 开头的说明）。标签只在 scale set 第一次建时
#                             写进 GitHub，改标签要先 helm uninstall 这个 scale set 再装（docs/contributing/ci-runner-arc.md）
#   --min-runners N           常驻空闲 runner 数（默认 0）
#   --max-runners N           同时最多几个 runner pod（默认 2）
#   认证（二选一）：
#   --app-id ID               GitHub App 的 App ID（或 Client ID）；--installation-id ID；--private-key-file PATH
#   --pat                     用 PAT（令牌从环境变量 GITHUB_PAT 读，或交互输入）
#   不给认证参数也没设环境变量时，在终端里会交互询问。令牌与私钥不写进仓库、不进命令行、不进 helm values（需要文件时只用内存盘上权限 600 的临时文件，退出即删）。
#
# 环境变量（可选）：
#   GITHUB_APP_ID / GITHUB_APP_INSTALLATION_ID / GITHUB_APP_PRIVATE_KEY_FILE（或 GITHUB_APP_PRIVATE_KEY=PEM 内容） / GITHUB_PAT
#   K3S_REGISTRIES_YAML       一份 k3s 的 registries.yaml（镜像加速，格式见 k3s 文档），会复制到 /etc/rancher/k3s/registries.yaml
#   DIND_REGISTRY_MIRRORS     dind 里 dockerd 的镜像加速，逗号分隔（只对 Docker Hub 生效）
#   DIND_INSECURE_REGISTRIES  dind 里 dockerd 允许走 http 的仓库，逗号分隔（host:port）
#   DIND_HOSTPATH_CACHE=1     把 dockerd 的镜像目录换成宿主固定目录，大镜像只拉一次。只能配 --max-runners 1（spike 用）
#   ARC_CHART_DIR             离线用：放着 gha-runner-scale-set-controller-<版本>.tgz 和 gha-runner-scale-set-<版本>.tgz 的目录
#   HELM_TARBALL / HELM_SHA256  离线用：helm 的 tar.gz 路径、它的 sha256
#   SKIP_PREPULL=1            不预拉镜像（默认会预拉，慢网络下比让 helm 等着好排错）
#   ASSUME_YES=1              uninstall 时不再确认
#
# 约定：每步做完都检查并打印 ok；出错立刻退出并说明是哪一步；重跑是幂等的（已经满足的步骤会跳过）。
# 这个脚本没有在真机上跑过：写它的环境没有 WSL2、没有 systemd、拿不到 helm 二进制。能在那里验证的（语法、shellcheck、
# 校验和、JWT 签名、daemon.json 生成）都验过，见 PR 说明；其余靠你第一次执行时 preflight 和每步的检查把关。

set -Eeuo pipefail

# ----------------------------------------------------------------------------------------------
# 钉死的版本（都选发布满两周以上的；日期是标签对应提交的日期，读取日 2026-10-18）
# ----------------------------------------------------------------------------------------------
# k3s v1.36.5+k3s1：提交 2026-09-24。二进制的 sha256 取自同一发布的 sha256sum-amd64.txt，并实际下载重算过一致。
K3S_VERSION="v1.36.5+k3s1"
K3S_SHA256_AMD64="d73847bcd3c5fccef0115b372e2f9a91f3032dc84bbf71518a4617565294d313"
# k3s 官方安装脚本（get.k3s.io 提供的就是它）：取自同一标签的 install.sh，sha256 实际算过。
K3S_INSTALL_SH_SHA256="46177d4c99440b4c0311b67233823a8e8a2fc09693f6c89af1a7161e152fbfad"
# helm v3.22.0：提交 2026-09-09。ARC 文档要求 Helm 3。sha256 没有内置（写脚本的环境连不上 get.helm.sh），
# 默认从 get.helm.sh 取同名 .sha256sum 校验；想钉死就设 HELM_SHA256。
HELM_VERSION="v3.22.0"
# ARC 的两个 chart 同版本：0.14.2（标签提交 2026-05-22）。0.15.0 的发布日期读不到，且模板改动大，不选。
ARC_CHART_VERSION="0.14.2"
# runner 镜像：2.337.0（标签提交 2026-08-26）。2.338.0 的提交是 2026-10-06，未满两周。
# 注意：GitHub 会拒绝太旧的 runner 版本，遇到 "Runner version ... is deprecated" 就升到当时满两周的最新版。
RUNNER_IMAGE_TAG="2.337.0"
# dind：与 runner 镜像里的 docker CLI 同版本（actions-runner 2.337.0 的 Dockerfile 写 DOCKER_VERSION=29.7.2；moby 29.7.2 提交 2026-08-05）。
DIND_IMAGE_TAG="29.7.2-dind"

ARC_CONTROLLER_IMAGE="ghcr.io/actions/gha-runner-scale-set-controller:${ARC_CHART_VERSION}"
RUNNER_IMAGE="ghcr.io/actions/actions-runner:${RUNNER_IMAGE_TAG}"
DIND_IMAGE="docker.io/library/docker:${DIND_IMAGE_TAG}"
ARC_CONTROLLER_CHART_OCI="oci://ghcr.io/actions/actions-runner-controller-charts/gha-runner-scale-set-controller"
ARC_SCALE_SET_CHART_OCI="oci://ghcr.io/actions/actions-runner-controller-charts/gha-runner-scale-set"

# ----------------------------------------------------------------------------------------------
# 参数与默认值
# ----------------------------------------------------------------------------------------------
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ARC_NAMESPACE_SYSTEM="arc-systems"
ARC_NAMESPACE_RUNNERS="arc-runners"
ARC_CONTROLLER_RELEASE="arc"
ARC_SECRET_NAME="katana-arc-github"         # 要与 values.yaml 的 githubConfigSecret 一致
ARC_DAEMON_CONFIGMAP="katana-arc-dind-daemon" # 要与 values.yaml 里 dind-daemon-config 卷的 configMap 名一致
K3S_KUBECONFIG="/etc/rancher/k3s/k3s.yaml"
HELM_BIN_DIR="/usr/local/bin"

GITHUB_CONFIG_URL="${GITHUB_CONFIG_URL:-}"
GITHUB_API_URL="${GITHUB_API_URL:-https://api.github.com}"   # 自检调的 API 地址；自测时指向本地桩
ARC_SCALE_SET_NAME="${ARC_SCALE_SET_NAME:-katana-arc}"
ARC_SCALE_SET_LABELS="${ARC_SCALE_SET_LABELS:-}"
ARC_MIN_RUNNERS="${ARC_MIN_RUNNERS:-0}"
ARC_MAX_RUNNERS="${ARC_MAX_RUNNERS:-2}"
GITHUB_APP_ID="${GITHUB_APP_ID:-}"
GITHUB_APP_INSTALLATION_ID="${GITHUB_APP_INSTALLATION_ID:-}"
GITHUB_APP_PRIVATE_KEY_FILE="${GITHUB_APP_PRIVATE_KEY_FILE:-}"
GITHUB_APP_PRIVATE_KEY="${GITHUB_APP_PRIVATE_KEY:-}"   # 私钥的 PEM 内容（和 _FILE 二选一）
GITHUB_PAT="${GITHUB_PAT:-}"
K3S_REGISTRIES_YAML="${K3S_REGISTRIES_YAML:-}"
DIND_REGISTRY_MIRRORS="${DIND_REGISTRY_MIRRORS:-}"
DIND_INSECURE_REGISTRIES="${DIND_INSECURE_REGISTRIES:-}"
DIND_HOSTPATH_CACHE="${DIND_HOSTPATH_CACHE:-0}"
ARC_CHART_DIR="${ARC_CHART_DIR:-}"
HELM_TARBALL="${HELM_TARBALL:-}"
HELM_SHA256="${HELM_SHA256:-}"
SKIP_PREPULL="${SKIP_PREPULL:-0}"
ASSUME_YES="${ASSUME_YES:-0}"
K3S_ALLOW_UPGRADE="${K3S_ALLOW_UPGRADE:-0}"

# ----------------------------------------------------------------------------------------------
# 输出与错误处理
# ----------------------------------------------------------------------------------------------
STEP_NO=0
CURRENT_STEP="(开始前)"
PREFLIGHT_FAILS=0

step() { STEP_NO=$((STEP_NO + 1)); CURRENT_STEP="$*"; printf '\n==> [%s] %s\n' "$STEP_NO" "$*"; }
ok() { printf '    ok:   %s\n' "$*"; }
info() { printf '    ..    %s\n' "$*"; }
warn() { printf '    WARN: %s\n' "$*" >&2; }
die() { printf '    FAIL: %s\n' "$*" >&2; exit 1; }
# preflight 里的失败先记下，最后一起报，省得用户一项一项试。
check_fail() { printf '    FAIL: %s\n' "$*" >&2; PREFLIGHT_FAILS=$((PREFLIGHT_FAILS + 1)); }

on_err() {
  local rc=$1 line=$2
  printf '\nFAIL: 在「%s」出错（脚本第 %s 行，退出码 %s）。\n' "$CURRENT_STEP" "$line" "$rc" >&2
  printf '      按上面的提示处理后，原样重跑同一条命令即可，脚本是幂等的。\n' >&2
  exit "$rc"
}
trap 'on_err $? $LINENO' ERR

have() { command -v "$1" >/dev/null 2>&1; }

# 临时目录 / 文件统一登记，脚本退出时（不管成功失败）一起删。
TMP_PATHS=()
cleanup() { [ "${#TMP_PATHS[@]}" -eq 0 ] || rm -rf "${TMP_PATHS[@]}"; }
trap cleanup EXIT
# 这两个函数把结果写进调用方给的变量名（nameref），不能用 $(...) 取返回值：
# 那样登记 TMP_PATHS 是在子 shell 里做的，退出时清不掉。
mktmp_dir() { # mktmp_dir <变量名>
  local -n _mk_out=$1
  local _mk_d
  _mk_d="$(mktemp -d /var/tmp/katana-arc.XXXXXX)"
  TMP_PATHS+=("$_mk_d")
  _mk_out="$_mk_d"
}
# 放凭据的临时文件：权限 600，优先放内存盘。
mktmp_secret_file() { # mktmp_secret_file <变量名>
  local -n _mk_out=$1
  local _mk_base=/var/tmp _mk_f
  if [ -d /dev/shm ]; then _mk_base=/dev/shm; fi
  _mk_f="$(umask 077 && mktemp "$_mk_base/katana-arc-secret.XXXXXX")"
  TMP_PATHS+=("$_mk_f")
  _mk_out="$_mk_f"
}

# 下载：断点续传、重试、连接超时。第三个参数可选：期望的 sha256，不符就删掉文件并失败。
download() {
  local url=$1 dest=$2 sha=${3:-}
  info "下载 $url"
  local progress=(-sS)
  if [ -t 2 ]; then progress=(--progress-bar); fi
  curl -fL "${progress[@]}" --retry 5 --retry-delay 5 --retry-connrefused --connect-timeout 20 -C - -o "$dest" "$url"
  if [ -n "$sha" ]; then
    local got
    got="$(sha256sum "$dest" | awk '{print $1}')"
    if [ "$got" != "$sha" ]; then
      rm -f "$dest"
      die "sha256 不符：$url 期望 $sha，实际 $got（已删除下载的文件）"
    fi
    ok "sha256 校验通过（${sha:0:12}…）"
  fi
}

# 一律用 k3s 自带的 kubectl：WSL 的 PATH 里可能混进 Windows 那边的 kubectl。
run_kubectl() { KUBECONFIG="$K3S_KUBECONFIG" k3s kubectl "$@"; }
run_helm() { KUBECONFIG="$K3S_KUBECONFIG" helm "$@"; }

# ----------------------------------------------------------------------------------------------
# 认证：只在内存里；JWT 自检用 openssl
# ----------------------------------------------------------------------------------------------
b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }

# 用 App 私钥签一个 JWT（RS256）。iss 可以是 App ID 或 Client ID。
make_app_jwt() {
  local iss=$1 key=$2 now header payload sig
  now="$(date +%s)"
  header="$(printf '{"alg":"RS256","typ":"JWT"}' | b64url)"
  payload="$(printf '{"iat":%s,"exp":%s,"iss":"%s"}' "$((now - 60))" "$((now + 540))" "$iss" | b64url)"
  sig="$(printf '%s.%s' "$header" "$payload" | openssl dgst -sha256 -sign "$key" -binary | b64url)"
  printf '%s.%s.%s' "$header" "$payload" "$sig"
}

# 调 GitHub API，只回 HTTP 状态码，响应体写到 $3（给 sed 取字段用）。授权头从文件描述符读，不进 ps。
gh_api() {
  local method=$1 url=$2 out=$3 auth=$4
  curl -sS -m 30 -o "$out" -w '%{http_code}' -X "$method" \
    -H @<(printf 'Authorization: %s\n' "$auth") \
    -H 'Accept: application/vnd.github+json' -H 'X-GitHub-Api-Version: 2022-11-28' "$url"
}

repo_slug() { printf '%s' "${GITHUB_CONFIG_URL#https://github.com/}"; }

# 在装任何东西之前，用给定的凭据真的调一次 GitHub API，认证和权限不对马上说。
check_github_auth() {
  local slug out code
  slug="$(repo_slug)"
  out="$(mktemp)"
  if [ -n "$GITHUB_PAT" ]; then
    code="$(gh_api GET "${GITHUB_API_URL}/repos/${slug}/actions/runners" "$out" "Bearer ${GITHUB_PAT}")" || code=000
    case "$code" in
      200) ok "PAT 能读 ${slug} 的 runners（Administration 权限够）" ;;
      401) check_fail "PAT 被 GitHub 拒绝（401）：令牌错了或过期了" ;;
      403|404) check_fail "PAT 读不了 ${slug} 的 runners（HTTP ${code}）：PAT 要有该仓库的 Administration: Read and write（经典 PAT 要 repo 范围）" ;;
      *) warn "没能用 PAT 调通 GitHub API（HTTP ${code}），网络问题的话先别管，装的时候 ARC 会再试" ;;
    esac
  else
    if ! have openssl; then
      warn "没有 openssl，跳过 GitHub App 的签名自检"
      rm -f "$out"; return 0
    fi
    local jwt tok
    jwt="$(make_app_jwt "$GITHUB_APP_ID" "$GITHUB_APP_PRIVATE_KEY_FILE")" || { check_fail "用私钥签 JWT 失败：${GITHUB_APP_PRIVATE_KEY_FILE} 不是有效的 RSA 私钥（PEM）？"; rm -f "$out"; return 0; }
    code="$(gh_api POST "${GITHUB_API_URL}/app/installations/${GITHUB_APP_INSTALLATION_ID}/access_tokens" "$out" "Bearer ${jwt}")" || code=000
    case "$code" in
      201)
        tok="$(sed -n 's/.*"token": *"\([^"]*\)".*/\1/p' "$out" | head -n 1)"
        code="$(gh_api GET "${GITHUB_API_URL}/repos/${slug}/actions/runners" "$out" "Bearer ${tok}")" || code=000
        if [ "$code" = 200 ]; then
          ok "App 能换到安装令牌，并能读 ${slug} 的 runners（Administration 权限够，装在了这个仓库上）"
        else
          check_fail "App 换到了令牌，但读 ${slug} 的 runners 失败（HTTP ${code}）：App 没装到这个仓库，或缺 Administration: Read and write"
        fi
        ;;
      401) check_fail "GitHub 不认这个 App（401）：App ID、私钥对不上，或本机时钟偏差超过 1 分钟" ;;
      404) check_fail "找不到安装 ${GITHUB_APP_INSTALLATION_ID}（404）：Installation ID 填错，或 App 没装" ;;
      *) warn "没能调通 GitHub API（HTTP ${code}），网络问题的话先别管，装的时候 ARC 会再试" ;;
    esac
  fi
  rm -f "$out"
}

# ----------------------------------------------------------------------------------------------
# 输入检查
# ----------------------------------------------------------------------------------------------
prompt_missing_inputs() {
  [ -t 0 ] || return 0
  if [ -z "$GITHUB_CONFIG_URL" ]; then
    read -r -p "runner 注册到哪个仓库（https://github.com/<owner>/<repo>）： " GITHUB_CONFIG_URL
  fi
  if [ -z "$GITHUB_PAT" ] && [ -z "$GITHUB_APP_ID" ]; then
    local mode
    read -r -p "认证方式 [app/pat]（推荐 app）： " mode
    if [ "$mode" = pat ]; then
      read -r -s -p "PAT（输入时不回显）： " GITHUB_PAT
      printf '\n'
    else
      read -r -p "App ID（或 Client ID）： " GITHUB_APP_ID
    fi
  fi
  if [ -n "$GITHUB_APP_ID" ]; then
    [ -n "$GITHUB_APP_INSTALLATION_ID" ] || read -r -p "Installation ID： " GITHUB_APP_INSTALLATION_ID
    [ -n "$GITHUB_APP_PRIVATE_KEY_FILE" ] || read -r -p "私钥 .pem 文件的路径： " GITHUB_APP_PRIVATE_KEY_FILE
  fi
}

validate_inputs() {
  # 私钥给的是 PEM 内容：落到权限 600 的内存盘临时文件，退出时删。
  if [ -n "$GITHUB_APP_PRIVATE_KEY" ] && [ -z "$GITHUB_APP_PRIVATE_KEY_FILE" ]; then
    mktmp_secret_file GITHUB_APP_PRIVATE_KEY_FILE
    printf '%s\n' "$GITHUB_APP_PRIVATE_KEY" >"$GITHUB_APP_PRIVATE_KEY_FILE"
  fi
  [[ "$GITHUB_CONFIG_URL" =~ ^https://github\.com/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]] \
    || check_fail "--repo-url 要写成 https://github.com/<owner>/<repo>（现在是「${GITHUB_CONFIG_URL}」）"
  [[ "$ARC_SCALE_SET_NAME" =~ ^[a-z0-9]([-a-z0-9]*[a-z0-9])?$ ]] && [ "${#ARC_SCALE_SET_NAME}" -le 45 ] \
    || check_fail "--scale-set-name 只能是小写字母、数字、连字符，最长 45 个字符（现在是「${ARC_SCALE_SET_NAME}」）"
  [ -z "$ARC_SCALE_SET_LABELS" ] || [[ "$ARC_SCALE_SET_LABELS" =~ ^[a-z0-9][-a-z0-9]*(,[a-z0-9][-a-z0-9]*)*$ ]] \
    || check_fail "--labels 要写成逗号分隔的小写字母、数字、连字符，不带空格（现在是「${ARC_SCALE_SET_LABELS}」）"
  [[ "$ARC_MIN_RUNNERS" =~ ^[0-9]+$ && "$ARC_MAX_RUNNERS" =~ ^[0-9]+$ ]] \
    || check_fail "--min-runners / --max-runners 要是非负整数"
  if [[ "$ARC_MIN_RUNNERS" =~ ^[0-9]+$ && "$ARC_MAX_RUNNERS" =~ ^[0-9]+$ ]] && [ "$ARC_MIN_RUNNERS" -gt "$ARC_MAX_RUNNERS" ]; then
    check_fail "min-runners 不能大于 max-runners"
  fi
  if [ "$DIND_HOSTPATH_CACHE" = 1 ] && [ "$ARC_MAX_RUNNERS" -gt 1 ]; then
    check_fail "DIND_HOSTPATH_CACHE=1 只能配 --max-runners 1（两个 dockerd 不能共用同一个目录）"
  fi
  if [ -n "$GITHUB_PAT" ] && [ -n "$GITHUB_APP_ID" ]; then
    check_fail "PAT 和 GitHub App 只能给一种"
  elif [ -z "$GITHUB_PAT" ] && [ -z "$GITHUB_APP_ID" ]; then
    check_fail "没有给认证：要么 App（App ID + Installation ID + 私钥文件），要么 PAT"
  elif [ -n "$GITHUB_APP_ID" ]; then
    [[ "$GITHUB_APP_INSTALLATION_ID" =~ ^[0-9]+$ ]] || check_fail "Installation ID 要是数字（现在是「${GITHUB_APP_INSTALLATION_ID}」）"
    [ -r "$GITHUB_APP_PRIVATE_KEY_FILE" ] || check_fail "读不到私钥文件「${GITHUB_APP_PRIVATE_KEY_FILE}」"
  fi
  if [ -n "$K3S_REGISTRIES_YAML" ] && [ ! -r "$K3S_REGISTRIES_YAML" ]; then
    check_fail "读不到 K3S_REGISTRIES_YAML「${K3S_REGISTRIES_YAML}」"
  fi
  if [ -n "$ARC_CHART_DIR" ]; then
    [ -r "$ARC_CHART_DIR/gha-runner-scale-set-controller-${ARC_CHART_VERSION}.tgz" ] \
      && [ -r "$ARC_CHART_DIR/gha-runner-scale-set-${ARC_CHART_VERSION}.tgz" ] \
      || check_fail "ARC_CHART_DIR 里要有 gha-runner-scale-set-controller-${ARC_CHART_VERSION}.tgz 和 gha-runner-scale-set-${ARC_CHART_VERSION}.tgz"
  fi
}

# ----------------------------------------------------------------------------------------------
# preflight
# ----------------------------------------------------------------------------------------------
http_code() { curl -sS -m 15 -o /dev/null -w '%{http_code}' "$1" 2>/dev/null || true; }

cmd_preflight() {
  step "检查系统"
  PREFLIGHT_FAILS=0

  [ "$(id -u)" = 0 ] || check_fail "要用 root 跑（sudo bash $0 …）"
  [ "$(uname -m)" = x86_64 ] || check_fail "脚本只内置了 x86_64 的 k3s 校验和（现在是 $(uname -m)）"

  if grep -qi 'microsoft' /proc/version 2>/dev/null; then
    if grep -qi 'WSL2' /proc/version; then ok "WSL2（$(uname -r)）"; else check_fail "这是 WSL1，k3s 跑不了；要 WSL2"; fi
  else
    warn "不是 WSL（脚本在普通 Linux 上也能用，但文档的 WSL 部分不适用）"
  fi

  # systemd：k3s 官方安装脚本靠它（或 openrc）起服务。WSL 要在 /etc/wsl.conf 里开。
  if [ "$(ps -p 1 -o comm= 2>/dev/null | tr -d ' ')" = systemd ]; then
    ok "PID 1 是 systemd（$(systemctl is-system-running 2>/dev/null || true)）"
  else
    check_fail "PID 1 不是 systemd。在 /etc/wsl.conf 写 [boot] 与 systemd=true，然后在 PowerShell 里 wsl --shutdown 再进来（微软文档：learn.microsoft.com/windows/wsl/wsl-config）"
  fi

  # cgroup v2：Kubernetes 1.35 起 kubelet 默认不在 cgroup v1 节点上启动（kubernetes.io 的 cgroups 页，2026-10-18 读），k3s v1.36 就是 1.36。
  local cg
  cg="$(stat -fc %T /sys/fs/cgroup 2>/dev/null || true)"
  if [ "$cg" = cgroup2fs ]; then
    ok "cgroup v2（纯）"
  else
    check_fail "/sys/fs/cgroup 是「${cg}」，不是纯 cgroup v2（cgroup2fs）。WSL 2.5.1 起默认就是 v2：先 wsl --update；仍不行就在 %USERPROFILE%\\.wslconfig 的 [wsl2] 写 kernelCommandLine = cgroup_no_v1=all systemd.unified_cgroup_hierarchy=1，再 wsl --shutdown"
  fi

  local mem_kb mem_gb cpus
  mem_kb="$(awk '/^MemTotal:/ {print $2}' /proc/meminfo)"
  mem_gb=$((mem_kb / 1024 / 1024))
  cpus="$(nproc)"
  if [ "$mem_gb" -lt 6 ]; then
    check_fail "WSL 只有约 ${mem_gb} GiB 内存，太少。在 %USERPROFILE%\\.wslconfig 的 [wsl2] 里调大 memory（默认是 Windows 内存的 50%）"
  elif [ "$mem_gb" -lt 12 ]; then
    warn "WSL 约 ${mem_gb} GiB 内存：跑一个 Playwright 浏览器任务够，同时跑两个会紧。.wslconfig 的 memory 可以调大"
  else
    ok "内存约 ${mem_gb} GiB，${cpus} 个逻辑核"
  fi
  [ "$cpus" -ge 4 ] || warn "只有 ${cpus} 个逻辑核；.wslconfig 的 processors 可以调大"

  # 磁盘：k3s 和 dind 的镜像都落在这里；不能在 Windows 盘（/mnt/c，9p / drvfs）上，overlayfs 在那上面不工作。
  local fstype avail_gb
  fstype="$(df -PT /var/lib 2>/dev/null | awk 'NR==2 {print $2}')"
  avail_gb="$(df -PBG /var/lib 2>/dev/null | awk 'NR==2 {gsub("G","",$4); print $4}')"
  case "$fstype" in
    ext4|xfs|btrfs) ok "/var/lib 在 ${fstype} 上" ;;
    *) check_fail "/var/lib 在「${fstype}」上，容器的 overlayfs 需要 ext4 / xfs / btrfs（别把数据目录放到 /mnt/c）" ;;
  esac
  if [ "${avail_gb:-0}" -lt 40 ]; then
    check_fail "/var/lib 只剩 ${avail_gb:-?} GiB，至少要 40 GiB（k3s 镜像、Playwright 镜像约 3.7 GB、每个 job 的层）"
  else
    ok "/var/lib 剩余 ${avail_gb} GiB"
  fi

  # 工具
  local t
  for t in curl tar sha256sum awk sed grep ps stat df; do
    have "$t" || check_fail "缺命令 $t"
  done
  have openssl || warn "没有 openssl：GitHub App 的自检会跳过（装 openssl 包就有）"

  if [ -r /etc/resolv.conf ] && grep -Eq '^nameserver[[:space:]]+(127\.|::1)' /etc/resolv.conf; then
    warn "/etc/resolv.conf 的 nameserver 是回环地址：k3s 的 CoreDNS 会绕开它，通常没事，拉镜像报 DNS 错误时再查这里"
  fi
  if [ ! -e /proc/sys/net/bridge/bridge-nf-call-iptables ]; then
    info "没有 /proc/sys/net/bridge/bridge-nf-call-iptables（br_netfilter 还没加载）；k3s 启动时会尝试加载，之后 pod 网络不通再回头看这条"
  fi

  step "检查网络"
  local c
  c="$(http_code https://api.github.com)"
  if [ "$c" = 000 ]; then check_fail "连不上 api.github.com"; else ok "api.github.com 通（HTTP ${c}）"; fi
  c="$(http_code https://github.com)"
  if [ "$c" = 000 ]; then check_fail "连不上 github.com（k3s 二进制、install.sh 从这里下）"; else ok "github.com 通（HTTP ${c}）"; fi
  c="$(http_code https://ghcr.io/v2/)"
  if [ "$c" = 000 ]; then
    [ -n "$K3S_REGISTRIES_YAML" ] || warn "连不上 ghcr.io（runner / controller 镜像和 ARC 的 chart 从这里拉）。有镜像加速就设 K3S_REGISTRIES_YAML，chart 可以用 ARC_CHART_DIR 离线给"
  else ok "ghcr.io 通（HTTP ${c}）"; fi
  c="$(http_code https://get.helm.sh/helm-${HELM_VERSION}-linux-amd64.tar.gz.sha256sum)"
  if [ "$c" = 000 ]; then
    { [ -n "$HELM_TARBALL" ] || have helm; } || warn "连不上 get.helm.sh；可以自己下好 helm 再设 HELM_TARBALL 与 HELM_SHA256"
  else ok "get.helm.sh 通（HTTP ${c}）"; fi

  # 时钟：GitHub App 的 JWT 对时钟很敏感；WSL 在 Windows 休眠恢复后常常慢几分钟。
  local srv_date srv_epoch skew
  srv_date="$(curl -sSI -m 15 https://api.github.com 2>/dev/null | awk -F': ' 'tolower($1)=="date" {sub("\r","",$2); print $2; exit}')"
  if [ -n "$srv_date" ] && srv_epoch="$(date -d "$srv_date" +%s 2>/dev/null)"; then
    skew=$(( $(date +%s) - srv_epoch ))
    [ "$skew" -lt 0 ] && skew=$((-skew))
    if [ "$skew" -gt 60 ]; then
      check_fail "本机时钟与 GitHub 差 ${skew} 秒，App 的 JWT 会被拒。在 PowerShell 里 wsl --shutdown 重启 WSL，或 hwclock -s"
    else
      ok "时钟与 GitHub 相差 ${skew} 秒"
    fi
  fi

  step "检查输入与认证"
  prompt_missing_inputs
  local before=$PREFLIGHT_FAILS
  validate_inputs
  if [ "$PREFLIGHT_FAILS" -eq "$before" ]; then
    ok "输入格式没问题"
    check_github_auth
  fi

  if [ "$PREFLIGHT_FAILS" -gt 0 ]; then
    die "preflight 有 ${PREFLIGHT_FAILS} 项没过，见上面的 FAIL。"
  fi
  ok "preflight 全部通过"
}

# ----------------------------------------------------------------------------------------------
# k3s
# ----------------------------------------------------------------------------------------------
# 写文件，内容没变就不动；变了返回 0（调用方据此决定要不要重启），没变返回 1。
write_if_changed() {
  local dest=$1 content=$2
  if [ -f "$dest" ] && [ "$(cat "$dest")" = "$content" ]; then return 1; fi
  mkdir -p "$(dirname "$dest")"
  printf '%s\n' "$content" >"$dest"
  return 0
}

wait_for() { # wait_for <秒> <描述> <命令…>
  local secs=$1 what=$2; shift 2
  local i=0
  until "$@" >/dev/null 2>&1; do
    i=$((i + 5))
    [ "$i" -le "$secs" ] || die "等 ${what} 超过 ${secs} 秒"
    sleep 5
  done
}

cmd_k3s() {
  step "安装 k3s ${K3S_VERSION}"
  [ "$(id -u)" = 0 ] || die "要用 root 跑"
  local tmp changed=0 cur=""
  mktmp_dir tmp

  if have k3s; then cur="$(k3s --version 2>/dev/null | awk 'NR==1 {print $3}')"; fi
  if [ "$cur" = "$K3S_VERSION" ]; then
    ok "k3s 已是 ${K3S_VERSION}，不重新下载"
  elif [ -n "$cur" ] && [ "$K3S_ALLOW_UPGRADE" != 1 ]; then
    die "本机已有 k3s ${cur}，脚本钉的是 ${K3S_VERSION}。确认要替换就设 K3S_ALLOW_UPGRADE=1 再跑"
  else
    # 下载 URL 里的 + 要写成 %2B。
    download "https://github.com/k3s-io/k3s/releases/download/${K3S_VERSION//+/%2B}/k3s" "$tmp/k3s" "$K3S_SHA256_AMD64"
    # 先放到同目录再 mv：直接覆盖正在运行的二进制会报 Text file busy。
    install -m 0755 "$tmp/k3s" /usr/local/bin/k3s.new
    mv -f /usr/local/bin/k3s.new /usr/local/bin/k3s
    changed=1
    ok "已装 /usr/local/bin/k3s"
  fi

  # 配置放 config.yaml.d 的 drop-in，不碰用户可能已有的 /etc/rancher/k3s/config.yaml。
  # 关掉 traefik 和 servicelb：CI 用不到，少两个常驻服务。
  if write_if_changed /etc/rancher/k3s/config.yaml.d/10-katana-arc.yaml \
'write-kubeconfig-mode: "0600"
disable:
  - traefik
  - servicelb'; then changed=1; ok "写了 /etc/rancher/k3s/config.yaml.d/10-katana-arc.yaml"; else ok "k3s 配置没变"; fi

  if [ -n "$K3S_REGISTRIES_YAML" ]; then
    if ! cmp -s "$K3S_REGISTRIES_YAML" /etc/rancher/k3s/registries.yaml 2>/dev/null; then
      install -D -m 0600 "$K3S_REGISTRIES_YAML" /etc/rancher/k3s/registries.yaml
      changed=1
      ok "已复制 registries.yaml（镜像加速）"
    else
      ok "registries.yaml 没变"
    fi
  fi

  download "https://raw.githubusercontent.com/k3s-io/k3s/${K3S_VERSION//+/%2B}/install.sh" "$tmp/install.sh" "$K3S_INSTALL_SH_SHA256"
  # 二进制已经放好了，让官方脚本只建服务、符号链接（kubectl / crictl / ctr）和 k3s-uninstall.sh。
  # HTTP(S)_PROXY / NO_PROXY 若在当前环境里，官方脚本会写进服务的环境文件（k3s 文档「Configuring an HTTP proxy」）。
  local force=false
  if [ "$changed" = 1 ]; then force=true; fi
  INSTALL_K3S_SKIP_DOWNLOAD=true INSTALL_K3S_VERSION="$K3S_VERSION" INSTALL_K3S_FORCE_RESTART="$force" \
    sh "$tmp/install.sh" server
  ok "官方 install.sh 跑完"
  # 配置没变时官方脚本不会重启服务；服务若是停着的（WSL 重启后没起来），这里补一下。
  if ! systemctl is-active --quiet k3s; then
    systemctl start k3s
  fi

  info "等 API 就绪"
  wait_for 300 "k3s API 就绪" run_kubectl get --raw=/readyz
  ok "API /readyz 通过"
  wait_for 300 "节点 Ready" run_kubectl wait --for=condition=Ready node --all --timeout=5s
  ok "节点 Ready：$(run_kubectl get node -o jsonpath='{.items[0].metadata.name} {.items[0].status.nodeInfo.kubeletVersion}')"
  run_kubectl -n kube-system rollout status deploy/coredns --timeout=300s >/dev/null
  ok "CoreDNS 就绪"
  if [ "$(stat -fc %T /sys/fs/cgroup)" = cgroup2fs ]; then
    ok "kubelet 在纯 cgroup v2 上运行"
  else
    warn "/sys/fs/cgroup 不是 cgroup2fs，但 kubelet 已经起来了（可能配了 failCgroupV1=false）；k3s v1.36 不建议这样"
  fi
}

# ----------------------------------------------------------------------------------------------
# helm
# ----------------------------------------------------------------------------------------------
cmd_helm() {
  step "安装 helm ${HELM_VERSION}"
  [ "$(id -u)" = 0 ] || die "要用 root 跑"
  local cur=""
  if have helm; then cur="$(helm version --template '{{.Version}}' 2>/dev/null || true)"; fi
  if [ "$cur" = "$HELM_VERSION" ]; then
    ok "helm 已是 ${HELM_VERSION}"
    return 0
  fi
  [ -z "$cur" ] || info "本机 helm 是 ${cur}，换成钉的 ${HELM_VERSION}"

  local tmp tarball sha
  mktmp_dir tmp
  tarball="$tmp/helm.tar.gz"
  if [ -n "$HELM_TARBALL" ]; then
    cp "$HELM_TARBALL" "$tarball"
    [ -n "$HELM_SHA256" ] || warn "给了 HELM_TARBALL 却没给 HELM_SHA256：这次不校验"
    sha="$HELM_SHA256"
  else
    sha="$HELM_SHA256"
    if [ -z "$sha" ]; then
      download "https://get.helm.sh/helm-${HELM_VERSION}-linux-amd64.tar.gz.sha256sum" "$tmp/helm.sha256sum"
      sha="$(awk '{print $1; exit}' "$tmp/helm.sha256sum")"
      [[ "$sha" =~ ^[0-9a-f]{64}$ ]] || die "从 get.helm.sh 取到的校验和格式不对：「${sha}」"
      info "校验和取自 get.helm.sh（与二进制同一站点；想钉死就把它记下来，下次设 HELM_SHA256）：${sha}"
    fi
    download "https://get.helm.sh/helm-${HELM_VERSION}-linux-amd64.tar.gz" "$tarball"
  fi
  if [ -n "$sha" ]; then
    [ "$(sha256sum "$tarball" | awk '{print $1}')" = "$sha" ] || die "helm 的 sha256 不符（期望 ${sha}）"
    ok "helm sha256 校验通过"
  fi
  tar -xzf "$tarball" -C "$tmp" linux-amd64/helm
  install -m 0755 "$tmp/linux-amd64/helm" "$HELM_BIN_DIR/helm"
  [ "$(helm version --template '{{.Version}}')" = "$HELM_VERSION" ] || die "装完 helm 版本对不上"
  ok "helm $(helm version --template '{{.Version}}') 已装"
}

# ----------------------------------------------------------------------------------------------
# ARC
# ----------------------------------------------------------------------------------------------
split_csv_json() { # "a,b" → "a","b"
  local IFS=, item out="" first=1
  for item in $1; do
    [ -n "$item" ] || continue
    [[ "$item" =~ ^[A-Za-z0-9._:/-]+$ ]] || die "镜像加速 / 仓库地址里有不允许的字符：「${item}」"
    if [ "$first" = 1 ]; then first=0; else out+=","; fi
    out+="\"${item}\""
  done
  printf '%s' "$out"
}

# 生成 dind 里 dockerd 的 daemon.json。镜像加速只对 Docker Hub 生效（dockerd 的 registry-mirrors 就是这个语义）。
render_daemon_json() {
  local mirrors insecure out="{" sep=""
  mirrors="$(split_csv_json "$DIND_REGISTRY_MIRRORS")"
  insecure="$(split_csv_json "$DIND_INSECURE_REGISTRIES")"
  if [ -n "$mirrors" ]; then out+="${sep}\"registry-mirrors\":[${mirrors}]"; sep=","; fi
  if [ -n "$insecure" ]; then out+="${sep}\"insecure-registries\":[${insecure}]"; sep=","; fi
  printf '%s}' "$out"
}

apply_stdin() { run_kubectl apply -f - >/dev/null; }

ensure_namespaces() {
  local ns
  for ns in "$ARC_NAMESPACE_SYSTEM" "$ARC_NAMESPACE_RUNNERS"; do
    run_kubectl create namespace "$ns" --dry-run=client -o yaml | apply_stdin
    ok "命名空间 ${ns}"
  done
}

ensure_secret() {
  if [ -n "$GITHUB_PAT" ]; then
    # 令牌写进权限 600 的内存盘临时文件再交给 kubectl，不出现在命令行参数里；脚本退出时删除。
    local f
    mktmp_secret_file f
    printf '%s' "$GITHUB_PAT" >"$f"
    run_kubectl -n "$ARC_NAMESPACE_RUNNERS" create secret generic "$ARC_SECRET_NAME" \
      --from-file=github_token="$f" \
      --dry-run=client -o yaml | apply_stdin
  else
    run_kubectl -n "$ARC_NAMESPACE_RUNNERS" create secret generic "$ARC_SECRET_NAME" \
      --from-literal=github_app_id="$GITHUB_APP_ID" \
      --from-literal=github_app_installation_id="$GITHUB_APP_INSTALLATION_ID" \
      --from-file=github_app_private_key="$GITHUB_APP_PRIVATE_KEY_FILE" \
      --dry-run=client -o yaml | apply_stdin
  fi
  run_kubectl -n "$ARC_NAMESPACE_RUNNERS" get secret "$ARC_SECRET_NAME" >/dev/null
  ok "Secret ${ARC_NAMESPACE_RUNNERS}/${ARC_SECRET_NAME}（令牌只放在集群里，不写进仓库或 helm values）"
}

ensure_daemon_configmap() {
  local json f dir
  json="$(render_daemon_json)"
  mktmp_dir dir
  f="$dir/daemon.json"
  printf '%s' "$json" >"$f"
  run_kubectl -n "$ARC_NAMESPACE_RUNNERS" create configmap "$ARC_DAEMON_CONFIGMAP" \
    --from-file=daemon.json="$f" --dry-run=client -o yaml | apply_stdin
  ok "ConfigMap ${ARC_DAEMON_CONFIGMAP}：${json}"
}

chart_ref() { # chart_ref <controller|scale-set>
  local kind=$1 name
  if [ "$kind" = controller ]; then name="gha-runner-scale-set-controller"; else name="gha-runner-scale-set"; fi
  if [ -n "$ARC_CHART_DIR" ]; then
    printf '%s/%s-%s.tgz' "$ARC_CHART_DIR" "$name" "$ARC_CHART_VERSION"
  elif [ "$kind" = controller ]; then
    printf '%s' "$ARC_CONTROLLER_CHART_OCI"
  else
    printf '%s' "$ARC_SCALE_SET_CHART_OCI"
  fi
}

# OCI 引用要带 --version；本地 tgz 自带版本，不能再带。
chart_version_args() { [ -n "$ARC_CHART_DIR" ] || printf -- '--version\n%s\n' "$ARC_CHART_VERSION"; }

scale_set_values_args() {
  printf -- '-f\n%s\n' "$SCRIPT_DIR/values.yaml"
  if [ "$DIND_HOSTPATH_CACHE" = 1 ]; then printf -- '-f\n%s\n' "$SCRIPT_DIR/values-dind-hostpath-cache.yaml"; fi
  printf -- '--set\ngithubConfigUrl=%s\n' "$GITHUB_CONFIG_URL"
  printf -- '--set\ngithubConfigSecret=%s\n' "$ARC_SECRET_NAME"
  printf -- '--set\nminRunners=%s\n' "$ARC_MIN_RUNNERS"
  printf -- '--set\nmaxRunners=%s\n' "$ARC_MAX_RUNNERS"
  # chart 的 scaleSetLabels 是列表；helm --set 的列表写法是 {a,b}。
  if [ -n "$ARC_SCALE_SET_LABELS" ]; then printf -- '--set\nscaleSetLabels={%s}\n' "$ARC_SCALE_SET_LABELS"; fi
}

prepull_images() {
  if [ "$SKIP_PREPULL" = 1 ]; then info "SKIP_PREPULL=1：跳过预拉镜像"; return 0; fi
  local img start
  for img in "$ARC_CONTROLLER_IMAGE" "$RUNNER_IMAGE" "$DIND_IMAGE"; do
    info "预拉 ${img}（慢网络下可能要很久；用了 registries.yaml 的话走镜像）"
    start="$(date +%s)"
    if KUBECONFIG="$K3S_KUBECONFIG" k3s crictl pull "$img" >/dev/null; then
      ok "已拉取 ${img}（$(( $(date +%s) - start )) 秒）"
    else
      die "拉不下来 ${img}。镜像地址写错（tag 不存在）或网络不通；网络问题用 K3S_REGISTRIES_YAML 配镜像加速，然后重跑"
    fi
  done
}

cmd_arc() {
  step "安装 ARC（controller ${ARC_CHART_VERSION} + scale set ${ARC_SCALE_SET_NAME}）"
  [ "$(id -u)" = 0 ] || die "要用 root 跑"
  have helm || die "没有 helm，先跑 install.sh helm"
  have k3s || die "没有 k3s，先跑 install.sh k3s"
  run_kubectl get --raw=/readyz >/dev/null || die "k3s API 不可用，先跑 install.sh k3s"
  PREFLIGHT_FAILS=0
  prompt_missing_inputs
  validate_inputs
  [ "$PREFLIGHT_FAILS" -eq 0 ] || die "输入有 ${PREFLIGHT_FAILS} 项不对，见上面的 FAIL。"

  step "预拉镜像"
  prepull_images

  step "渲染自检（helm template，不碰集群）"
  local args=() line
  while IFS= read -r line; do args+=("$line"); done < <(scale_set_values_args)
  while IFS= read -r line; do args+=("$line"); done < <(chart_version_args)
  # helm template 里 lookup 查不到 controller，要显式给 controller 的 ServiceAccount（只用于这次渲染）。
  run_helm template "$ARC_SCALE_SET_NAME" "$(chart_ref scale-set)" --namespace "$ARC_NAMESPACE_RUNNERS" "${args[@]}" \
    --set controllerServiceAccount.namespace="$ARC_NAMESPACE_SYSTEM" \
    --set controllerServiceAccount.name="${ARC_CONTROLLER_RELEASE}-gha-rs-controller" >/dev/null
  ok "values 能渲染出完整的 AutoscalingRunnerSet"

  step "命名空间、Secret、dind 配置"
  ensure_namespaces
  ensure_secret
  ensure_daemon_configmap

  step "安装 controller（helm release ${ARC_CONTROLLER_RELEASE}，命名空间 ${ARC_NAMESPACE_SYSTEM}）"
  local cargs=()
  while IFS= read -r line; do cargs+=("$line"); done < <(chart_version_args)
  run_helm upgrade --install "$ARC_CONTROLLER_RELEASE" "$(chart_ref controller)" \
    --namespace "$ARC_NAMESPACE_SYSTEM" "${cargs[@]}" \
    --set image.tag="$ARC_CHART_VERSION" --wait --timeout 10m >/dev/null
  run_kubectl -n "$ARC_NAMESPACE_SYSTEM" rollout status deploy --timeout=300s >/dev/null
  ok "controller 就绪：$(run_kubectl -n "$ARC_NAMESPACE_SYSTEM" get deploy -o jsonpath='{.items[0].metadata.name}')"

  step "安装 runner scale set（helm release ${ARC_SCALE_SET_NAME}，命名空间 ${ARC_NAMESPACE_RUNNERS}）"
  # controller 只在 GitHub 上还没有这个 scale set 时写标签（autoscalingrunnerset_controller.go 的 createRunnerScaleSet，
  # 0.14.2 读），已经装过的 helm upgrade 改不了 GitHub 上的标签。
  if [ -n "$ARC_SCALE_SET_LABELS" ] && run_helm status "$ARC_SCALE_SET_NAME" -n "$ARC_NAMESPACE_RUNNERS" >/dev/null 2>&1; then
    warn "scale set ${ARC_SCALE_SET_NAME} 已经装过：--labels 不会改到 GitHub 上。要换标签先 helm uninstall ${ARC_SCALE_SET_NAME} -n ${ARC_NAMESPACE_RUNNERS} --wait 再重跑"
  fi
  run_helm upgrade --install "$ARC_SCALE_SET_NAME" "$(chart_ref scale-set)" \
    --namespace "$ARC_NAMESPACE_RUNNERS" "${args[@]}" >/dev/null
  run_kubectl -n "$ARC_NAMESPACE_RUNNERS" get autoscalingrunnersets.actions.github.com "$ARC_SCALE_SET_NAME" >/dev/null
  ok "AutoscalingRunnerSet ${ARC_SCALE_SET_NAME} 已建（min=${ARC_MIN_RUNNERS} max=${ARC_MAX_RUNNERS} 标签=${ARC_SCALE_SET_LABELS:-无}）"
}

# ----------------------------------------------------------------------------------------------
# verify / status
# ----------------------------------------------------------------------------------------------
# listener 是 controller 为每个 scale set 起的 pod（名字以 -listener 结尾）；它在线，说明 GitHub 那边认了这个 scale set。
listener_pods() { run_kubectl -n "$ARC_NAMESPACE_SYSTEM" get pods -o name 2>/dev/null | grep -- '-listener$' || true; }
listener_pods_exist() { [ -n "$(listener_pods)" ]; }

cmd_verify() {
  step "验证 ARC 是否在线"
  have k3s || die "没有 k3s"
  run_kubectl get --raw=/readyz >/dev/null || die "k3s API 不可用"
  ok "k3s API 就绪"
  run_kubectl -n "$ARC_NAMESPACE_SYSTEM" wait --for=condition=Available deploy --all --timeout=120s >/dev/null \
    || die "controller 没起来：kubectl -n ${ARC_NAMESPACE_SYSTEM} logs deploy/<controller>（KUBECONFIG=${K3S_KUBECONFIG}）"
  ok "controller Available"

  info "等 listener pod（最多 3 分钟）"
  wait_for 180 "listener pod 出现" listener_pods_exist
  local p
  for p in $(listener_pods); do
    run_kubectl -n "$ARC_NAMESPACE_SYSTEM" wait --for=condition=Ready "$p" --timeout=180s >/dev/null \
      || die "${p} 没 Ready：k3s kubectl -n ${ARC_NAMESPACE_SYSTEM} describe ${p}；多半是认证（App ID / Installation ID / 私钥 / 权限）或到 GitHub 的网络问题"
    ok "${p} Ready"
  done
  run_kubectl -n "$ARC_NAMESPACE_SYSTEM" get pods
  run_kubectl -n "$ARC_NAMESPACE_RUNNERS" get autoscalingrunnersets.actions.github.com

  cat <<EOF

下一步（在 Windows 上，任意装了 gh 的地方）：
  1. GitHub 仓库 Settings > Actions > Runners 里应该能看到 scale set「${ARC_SCALE_SET_NAME}」。
  2. 触发验证：gh workflow run arc-smoke.yml -R <owner>/<repo>   （要先合并 arc-smoke.yml，见 docs/contributing/ci-runner-arc.md）
  3. 看结果：gh run watch -R <owner>/<repo>
  runner pod 在跑时，这里可以看：KUBECONFIG=${K3S_KUBECONFIG} kubectl -n ${ARC_NAMESPACE_RUNNERS} get pods -w
EOF
}

cmd_status() {
  step "状态"
  if have k3s; then
    info "k3s：$(k3s --version 2>/dev/null | head -n 1)"
    systemctl is-active k3s 2>/dev/null | sed 's/^/    ..    k3s 服务：/' || true
  else
    info "k3s：未安装"; return 0
  fi
  if have helm; then info "helm：$(helm version --short 2>/dev/null)"; else info "helm：未安装"; fi
  if run_kubectl get --raw=/readyz >/dev/null 2>&1; then
    run_kubectl get nodes -o wide || true
    run_helm list -A || true
    run_kubectl -n "$ARC_NAMESPACE_SYSTEM" get pods 2>/dev/null || true
    run_kubectl -n "$ARC_NAMESPACE_RUNNERS" get pods 2>/dev/null || true
  else
    warn "k3s API 不可用"
  fi
}

# ----------------------------------------------------------------------------------------------
# uninstall
# ----------------------------------------------------------------------------------------------
cmd_uninstall() {
  step "卸载 ARC 与 k3s"
  [ "$(id -u)" = 0 ] || die "要用 root 跑"
  if [ "$ASSUME_YES" != 1 ]; then
    [ -t 0 ] || die "非交互环境要设 ASSUME_YES=1 才会卸载"
    local ans
    read -r -p "这会删掉本机的 k3s、ARC 和它们的全部数据。继续？输入 yes： " ans
    [ "$ans" = yes ] || die "已取消"
  fi

  if have k3s && have helm && run_kubectl get --raw=/readyz >/dev/null 2>&1; then
    # 先卸 scale set 再卸 controller：controller 的 finalizer 负责把 scale set 从 GitHub 上注销。
    if run_helm status "$ARC_SCALE_SET_NAME" -n "$ARC_NAMESPACE_RUNNERS" >/dev/null 2>&1; then
      run_helm uninstall "$ARC_SCALE_SET_NAME" -n "$ARC_NAMESPACE_RUNNERS" --wait --timeout 5m >/dev/null
      ok "已卸载 scale set ${ARC_SCALE_SET_NAME}"
    else
      info "没有 scale set ${ARC_SCALE_SET_NAME}"
    fi
    if run_helm status "$ARC_CONTROLLER_RELEASE" -n "$ARC_NAMESPACE_SYSTEM" >/dev/null 2>&1; then
      run_helm uninstall "$ARC_CONTROLLER_RELEASE" -n "$ARC_NAMESPACE_SYSTEM" --wait --timeout 5m >/dev/null
      ok "已卸载 controller"
    fi
    run_kubectl delete namespace "$ARC_NAMESPACE_RUNNERS" "$ARC_NAMESPACE_SYSTEM" --ignore-not-found --timeout=300s >/dev/null
    ok "命名空间已删"
  else
    warn "k3s / helm 不可用：跳过 helm 卸载。GitHub 上可能留着已离线的 scale set，到 Settings > Actions > Runners 手动删"
  fi

  if [ -x /usr/local/bin/k3s-uninstall.sh ]; then
    /usr/local/bin/k3s-uninstall.sh >/dev/null
    ok "k3s 已卸载（官方 k3s-uninstall.sh）"
  else
    info "没有 /usr/local/bin/k3s-uninstall.sh，k3s 应该没装"
  fi
  rm -rf /var/lib/katana-arc
  ok "已清 /var/lib/katana-arc（dind 缓存目录，如果有）"
  info "helm（${HELM_BIN_DIR}/helm）留着，不影响别的；不要了就自己删"
}

# ----------------------------------------------------------------------------------------------
# 入口
# ----------------------------------------------------------------------------------------------
usage() { sed -n '2,/^set -Eeuo/p' "${BASH_SOURCE[0]}" | sed '$d' | sed 's/^# \{0,1\}//'; }

parse_args() {
  SUBCOMMAND=all
  if [ "$#" -gt 0 ] && [[ "$1" != -* ]]; then SUBCOMMAND=$1; shift; fi
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --repo-url) GITHUB_CONFIG_URL=${2:?--repo-url 缺值}; shift 2 ;;
      --scale-set-name) ARC_SCALE_SET_NAME=${2:?--scale-set-name 缺值}; shift 2 ;;
      --labels) ARC_SCALE_SET_LABELS=${2:?--labels 缺值}; shift 2 ;;
      --min-runners) ARC_MIN_RUNNERS=${2:?--min-runners 缺值}; shift 2 ;;
      --max-runners) ARC_MAX_RUNNERS=${2:?--max-runners 缺值}; shift 2 ;;
      --app-id) GITHUB_APP_ID=${2:?--app-id 缺值}; shift 2 ;;
      --installation-id) GITHUB_APP_INSTALLATION_ID=${2:?--installation-id 缺值}; shift 2 ;;
      --private-key-file) GITHUB_APP_PRIVATE_KEY_FILE=${2:?--private-key-file 缺值}; shift 2 ;;
      --pat) USE_PAT=1; shift ;;
      -h|--help) SUBCOMMAND=help; shift ;;
      *) die "不认识的选项「$1」（--help 看用法）" ;;
    esac
  done
  # --pat：令牌只从环境变量或交互输入来，不接受命令行参数（命令行会进 ps 和 shell 历史）。
  if [ "${USE_PAT:-0}" = 1 ] && [ -z "$GITHUB_PAT" ] && [ -t 0 ]; then
    read -r -s -p "PAT（输入时不回显）： " GITHUB_PAT
    printf '\n'
  fi
}

main() {
  parse_args "$@"
  case "$SUBCOMMAND" in
    help) usage ;;
    preflight) cmd_preflight ;;
    k3s) cmd_k3s ;;
    helm) cmd_helm ;;
    arc) cmd_arc ;;
    verify) cmd_verify ;;
    status) cmd_status ;;
    uninstall) cmd_uninstall ;;
    all) cmd_preflight; cmd_k3s; cmd_helm; cmd_arc; cmd_verify ;;
    *) die "不认识的子命令「${SUBCOMMAND}」（--help 看用法）" ;;
  esac
}

# 被 source 时（自测用）不跑 main。
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
fi
