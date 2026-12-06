#!/usr/bin/env bash
# Install a private, non-root llama.cpp service on the booted Ubuntu installation.
set -euo pipefail

usage() {
    printf '%s\n' 'Usage: sudo bash scripts/setup-ubuntu-ai.sh --server /absolute/llama-server --model /absolute/Qwen3.5-9B-Q4_K_M.gguf --run-as USER [--listen 100.94.41.10]'
}

die() { printf 'My Kitchen AI: %s\n' "$*" >&2; exit 1; }

server=''
model=''
run_as=''
listen='100.94.41.10'
while (($#)); do
    case "$1" in
        --server) server=${2-} ;;
        --model) model=${2-} ;;
        --run-as) run_as=${2-} ;;
        --listen) listen=${2-} ;;
        --help|-h) usage; exit 0 ;;
        *) usage >&2; die 'Unknown argument.' ;;
    esac
    (($# >= 2)) || die "Missing value for $1."
    shift 2
done

[[ $EUID == 0 ]] || die 'Run this installer with sudo on the booted Ubuntu system.'
[[ -n $server && -n $model && -n $run_as ]] || { usage >&2; die 'All three paths/user options are required.'; }
for tool in systemctl systemd-analyze runuser realpath sha256sum ss install mktemp; do
    command -v "$tool" >/dev/null || die "Required Ubuntu command is missing: $tool."
done
systemctl show-environment >/dev/null 2>&1 || die 'The booted system must run systemd.'
uid=$(id -u -- "$run_as") || die 'The service user does not exist.'
gid=$(id -g -- "$run_as")
((uid > 0)) || die 'Choose the normal Ubuntu desktop user, not root.'

[[ $server == /* && -f $server && -x $server ]] || die '--server must be an existing absolute executable path.'
[[ $model == /* && -f $model ]] || die '--model must be an existing absolute file path.'
server=$(realpath -e -- "$server")
model=$(realpath -e -- "$model")
[[ $server != *$'\n'* && $server != *$'\r'* && $model != *$'\n'* && $model != *$'\r'* ]] || die 'Paths must not contain line breaks.'
[[ $server != *'$'* && $model != *'$'* ]] || die 'Use paths without dollar signs so systemd does not expand variables.'
runuser -u "$run_as" -- test -x "$server" || die 'The service user cannot execute llama-server.'
runuser -u "$run_as" -- test -r "$model" || die 'The service user cannot read the model.'

[[ $listen =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || die '--listen must be a private IPv4 address.'
IFS=. read -r a b c d <<< "$listen"
for octet in "$a" "$b" "$c" "$d"; do
    ((10#$octet <= 255)) || die 'Invalid IPv4 octet.'
done
a=$((10#$a)); b=$((10#$b)); c=$((10#$c)); d=$((10#$d))
if ! ((a == 127 || a == 10 || (a == 172 && b >= 16 && b <= 31) || (a == 192 && b == 168) || (a == 100 && b >= 64 && b <= 127))); then
    die 'Use loopback, RFC 1918 LAN, or Tailscale; public and wildcard bindings are refused.'
fi
listen="$a.$b.$c.$d"

expected_hash='03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8'
printf '%s\n' 'Verifying the Qwen3.5 9B Q4_K_M model; this may take a moment.'
actual_hash=$(sha256sum -- "$model")
[[ ${actual_hash%% *} == "$expected_hash" ]] || die 'The GGUF SHA-256 does not match the benchmarked model.'
help_text=$(runuser -u "$run_as" -- "$server" --help 2>&1) || die 'llama-server --help failed; check Linux runtime libraries and GPU drivers.'
for flag in --sleep-idle-seconds --reasoning-budget --offline --no-webui --no-slots --log-disable; do
    [[ $help_text == *"$flag"* ]] || die "This llama.cpp build lacks $flag; install a compatible build first."
done
[[ $help_text == *'--reasoning ['* ]] || die 'This llama.cpp build lacks the reasoning on/off switch.'

unit_name='my-kitchen-ai.service'
unit_path="/etc/systemd/system/$unit_name"
marker='# Managed by My Kitchen scripts/setup-ubuntu-ai.sh'
fragment=$(systemctl show "$unit_name" --property=FragmentPath --value 2>/dev/null || true)
dropins=$(systemctl show "$unit_name" --property=DropInPaths --value 2>/dev/null || true)
[[ -z $dropins ]] || die 'Existing service has overrides. Inspect it with: systemctl cat my-kitchen-ai.service'
if [[ -e $unit_path || -L $unit_path || -n $fragment ]]; then
    [[ -f $unit_path && ! -L $unit_path && $fragment == "$unit_path" ]] || die 'An existing service is not owned by this installer; inspect it with: systemctl cat my-kitchen-ai.service'
    IFS= read -r first_line < "$unit_path"
    [[ $first_line == "$marker" ]] || die 'Existing unit is not owned by this installer; preserve it and configure it manually.'
fi
listeners=$(ss -H -ltnp 'sport = :8080')
if [[ -n $listeners ]]; then
    service_pid=$(systemctl show "$unit_name" --property=MainPID --value)
    [[ $service_pid =~ ^[1-9][0-9]*$ && $listeners == *"pid=$service_pid,"* && $listeners != *$'\n'* ]] || die 'Port 8080 is occupied. Inspect sudo ss -ltnp "sport = :8080" and the existing AI service; stop only that service before retrying.'
fi

# Quote systemd arguments without invoking a shell or expanding percent specifiers.
unit_quote() {
    local value=$1
    value=${value//\\/\\\\}
    value=${value//\"/\\\"}
    value=${value//%/%%}
    printf '"%s"' "$value"
}
temp_dir=$(mktemp -d)
trap 'rm -f -- "$temp_dir/$unit_name"; rmdir -- "$temp_dir"' EXIT
temp_unit="$temp_dir/$unit_name"
cat > "$temp_unit" <<EOF
$marker
[Unit]
Description=My Kitchen private Qwen3.5 9B AI
Wants=network-online.target
After=network-online.target tailscaled.service
StartLimitIntervalSec=0

[Service]
Type=simple
User=$uid
Group=$gid
WorkingDirectory=$(unit_quote "$(dirname -- "$server")")
UnsetEnvironment=LLAMA_ARG_DEVICE GGML_VK_VISIBLE_DEVICES LLAMA_ARG_SPLIT_MODE
ExecStart=$(unit_quote "$server") --model $(unit_quote "$model") --host $listen --port 8080 --alias assistant --ctx-size 8192 --parallel 1 --n-gpu-layers 99 --reasoning off --reasoning-budget 0 --sleep-idle-seconds 3600 --offline --no-webui --no-slots --log-disable
Restart=on-failure
RestartSec=15
KillMode=control-group
TimeoutStopSec=30
StandardOutput=null
StandardError=null

[Install]
WantedBy=multi-user.target
EOF
systemd-analyze verify "$temp_unit" || die 'The prepared systemd unit failed validation; nothing was installed.'
if [[ -f $unit_path ]]; then
    backup="${unit_path}.backup.$(date +%Y%m%dT%H%M%S).$$"
    cp --preserve=mode,timestamps -- "$unit_path" "$backup"
    printf 'Previous unit saved: %s\n' "$backup"
fi
install -m 0644 -- "$temp_unit" "$unit_path"
systemctl daemon-reload
systemctl enable "$unit_name"
systemctl restart "$unit_name"
printf 'Installed %s. Check readiness with: curl --fail --max-time 10 http://%s:8080/v1/models\n' "$unit_name" "$listen"
printf '%s\n' 'The model alias is assistant. Idle unloading is 3600 seconds; the next inference request wakes it.'
