# Windows AI and automatic endpoint selection

My Kitchen runs on the app server PC. The dual-boot PC runs llama.cpp under
Ubuntu or Windows. Configure both private addresses once on the app server;
the app selects an available installation for each AI call. The AI PC must be
awake, connected, and running its model.

The selected model is **Qwen3.5 9B Q4_K_M**, with reasoning disabled to match
the app benchmark. Both installations keep the API alias `assistant`, so the
app's `LLM_MODEL` does not change when the GGUF changes. The verified Windows
model is `D:\tools\MyKitchenAI\models\Qwen3.5-9B-Q4_K_M.gguf` (5,680,522,464
bytes). Its SHA-256 is:

```text
03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8
```

The source is [Unsloth's Qwen3.5 9B GGUF repository](https://huggingface.co/unsloth/Qwen3.5-9B-GGUF),
revision `3885219b6810b007914f3a7950a8d1b469d598a5`. Use the regular
`Qwen3.5-9B-Q4_K_M.gguf`, matching this checksum. The tested runtime is
llama.cpp `b11840` with Vulkan on the RX 7900 XT. Older llama.cpp builds may
lack this architecture, the reasoning switches, or idle unloading.

## Install the Windows runtime and model

Use an official [llama.cpp release](https://github.com/ggml-org/llama.cpp/releases),
and verify the downloaded archive against its published SHA-256 digest. Extract
the whole archive, including its DLLs. Choose the Windows x64 Vulkan build for
supported AMD, Intel, or NVIDIA GPUs; a CUDA build is another option for NVIDIA.
Use a CPU build if no supported GPU is available. The installed GPU driver must
support the chosen backend.

Keep the runtime and launcher outside the repository in a durable directory
visible to both the interactive user and Task Scheduler, such as
`D:\tools\MyKitchenAI`. App-sandbox versions of `LOCALAPPDATA` can be invisible
to the scheduled task. Use the same GGUF model, quantization, context size,
and API alias as Ubuntu. A model stored only on the Ubuntu filesystem
must first be copied to storage Windows can read; do not download an unrelated
model as a substitute. Include every shard if the model is split into files.

The launcher defaults to `-Device auto`, letting llama.cpp prefer a discrete
GPU when one is available. This avoids relying on Vulkan device indexes, which
can change after a reboot. Auto mode clears process-local device-selection and
split-mode environment overrides; persistent user settings are unchanged.

To override that choice, check the selected backend's current device names:

```powershell
& 'D:\tools\MyKitchenAI\b11840-vulkan\llama-server.exe' --list-devices
```

Set `-Device Vulkan0`, `-Device CUDA0`, or another name from that command as
appropriate. `-Device none` uses the CPU.
The launcher sets one parallel generation slot and an 8192-token context by
default. Increase `-ContextSize` only within the model and hardware limits.
The available context must accommodate the app's prompts and generated output.
It also passes `--reasoning off --reasoning-budget 0`; the app needs the final
JSON or recipe answer within its output budget rather than a reasoning trace.

## Private address and firewall

Use a stable LAN IPv4 address or a Tailscale address. A Tailscale installation
in Windows has a separate device identity and address from the Ubuntu
installation on the same PC. On a LAN, a router reservation may give both OSes
the same address; in that case a single URL can suffice.

The launcher requires an exact loopback, RFC 1918, or Tailscale IPv4 address.
It waits up to 120 seconds for that address to appear at logon. Loopback is
useful for testing but cannot be reached from the separate app server. Use the
Windows PC's private address for normal operation. Avoid broad bindings such
as `0.0.0.0`, router port forwarding, or a public tunnel to llama.cpp.

If Windows Firewall blocks the app server, add an inbound rule in an elevated
PowerShell window, restricted to the actual app server source address. These
addresses are examples; replace both before running:

```powershell
$serverPath = 'D:\tools\MyKitchenAI\b11840-vulkan\llama-server.exe'
New-NetFirewallRule -DisplayName 'My Kitchen AI from app server' `
    -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8080 `
    -Program $serverPath -LocalAddress '100.100.10.2' `
    -RemoteAddress '100.100.10.10' -Profile Any
```

For Tailscale, restrict tailnet access to the app server as well. The launcher
does not enable API authentication; access is controlled by the private network
and firewall. If API keys are required, configure both servers consistently
using llama.cpp's supported key-file mechanism and set the same `LLM_API_KEY`
on the app server. Do not store keys in the repository or task arguments.

## Launch and start automatically at sign-in

Copy the checked-in launcher to the installation folder. In this example,
adjust the runtime/model paths and private address to the Windows installation:

```powershell
$aiRoot = 'D:\tools\MyKitchenAI'
New-Item -ItemType Directory -Path $aiRoot -Force > $null
$launcherPath = Join-Path $aiRoot 'start-windows-ai.ps1'
Copy-Item -LiteralPath '.\scripts\start-windows-ai.ps1' -Destination $launcherPath
$serverPath = Join-Path $aiRoot 'b11840-vulkan\llama-server.exe'
$modelPath = Join-Path $aiRoot 'models\Qwen3.5-9B-Q4_K_M.gguf'
$listenAddress = '100.100.10.2'
$modelAlias = 'assistant'

& $launcherPath -ServerPath $serverPath -ModelPath $modelPath `
    -ListenAddress $listenAddress -ModelAlias $modelAlias -Device auto `
    -IdleSeconds 3600
```

The foreground command stays running. Stop it before registering and starting
the task below. The app's readiness check looks for `LLM_MODEL` in each
endpoint's `/v1/models` response.

Create a task for the current user, using the same variables from above. It
starts a hidden PowerShell process after that user signs in, restarts failures
after one minute, and has no execution time limit. It does not need to store a
password or run with administrator privileges:

```powershell
$taskUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$taskArguments = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}" -ServerPath "{1}" -ModelPath "{2}" -ListenAddress "{3}" -ModelAlias "{4}" -Device auto -IdleSeconds 3600' -f `
    $launcherPath, $serverPath, $modelPath, $listenAddress, $modelAlias
$taskAction = New-ScheduledTaskAction `
    -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" `
    -Argument $taskArguments
$taskTrigger = New-ScheduledTaskTrigger -AtLogOn -User $taskUser
$taskPrincipal = New-ScheduledTaskPrincipal -UserId $taskUser `
    -LogonType Interactive -RunLevel Limited
$taskSettings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew `
    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName 'My Kitchen AI' -Action $taskAction `
    -Trigger $taskTrigger -Principal $taskPrincipal -Settings $taskSettings -Force
Start-ScheduledTask -TaskName 'My Kitchen AI'
```

Keep the same device, context, and idle choices in the task arguments and manual command.
This starts at sign-in, not before sign-in. The launcher prevents concurrent
copies in the same session and refuses an occupied port without stopping any
existing program. `--log-disable` and discarded native output prevent prompts
and answers from being saved in logs. Check Task Scheduler's `LastTaskResult`
for a failed startup; `267009` (`0x41301`) means the task is still running.

## Unload the model after one hour idle

The launcher defaults to `-IdleSeconds 3600`, passed to llama.cpp as
`--sleep-idle-seconds 3600`. After an hour without inference tasks, llama.cpp
unloads the model and KV cache from RAM/VRAM while keeping its small HTTP server
running. The next AI request reloads the model automatically, so its first
answer can take longer. The model still loads normally when the server starts.
To change the interval, set `-IdleSeconds` in both launch commands.

According to the official [sleep mode documentation](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md#sleeping-on-idle),
health, model-list, properties, and metrics checks neither wake the model nor
reset its idle timer. My Kitchen's model-list availability checks therefore
allow the model to stay asleep.

## Pause this Windows PC's AI while gaming

Use the desktop shortcut **Pause Kitchen AI for Games** before starting a game.
Wait for the paused confirmation. It disables this PC's existing
`My Kitchen AI (llama.cpp)` scheduled task, stops the launcher, and stops only
the matching Qwen3.5 server, releasing its model memory immediately. An AI
request already in progress will be interrupted. The task stays disabled
across sign-ins and reboots until you resume it.

After gaming, use **Resume Kitchen AI** and wait for the ready confirmation.
It re-enables the same task and checks that the model's `assistant` alias is
available. My Kitchen reconnects on its next AI request. While paused,
ordinary recipe, pantry, and grocery features still work. AI features require
the other configured endpoint.

The shortcuts use `scripts/control-windows-ai.ps1`, copied to
`D:\tools\MyKitchenAI\control-windows-ai.ps1`. The helper checks this PC's
task name and launch arguments, including the runtime, model, private address,
and port. If you use the example task above or change the installation, update
the helper to match. You can also run the commands from PowerShell:

```powershell
& 'D:\tools\MyKitchenAI\control-windows-ai.ps1' -Action Pause
& 'D:\tools\MyKitchenAI\control-windows-ai.ps1' -Action Resume
```

The normal commands show a status dialog. Add `-Quiet` for console output
without a dialog. A failed operation returns exit code 1. The existing task
runs under the current user.

## Set up the same model on Ubuntu

Use the booted Ubuntu installation on the AI PC, rather than a separate WSL
distribution. Preserve the existing AI service configuration before replacing
it. Inspect the process listening on port 8080 with
`sudo ss -ltnp 'sport = :8080'`; use `systemctl status <PID>` to identify its
unit, then `systemctl cat <unit>` to inspect that service. Stop and disable
only the old AI unit once its configuration has been saved. The installer below
refuses an occupied port and does not replace an unknown service.

Install a compatible Linux Vulkan runtime with its accompanying libraries.
For the pinned x64 release used in testing:

```sh
mkdir -p "$HOME/.local/share/my-kitchen-ai/b11840-vulkan"
cd "$HOME/.local/share/my-kitchen-ai"
curl --fail --location --retry 3 \
  --output llama-b11840-bin-ubuntu-vulkan-x64.tar.gz \
  https://github.com/ggml-org/llama.cpp/releases/download/b11840/llama-b11840-bin-ubuntu-vulkan-x64.tar.gz
printf '%s\n' 'f4dcde3cc4298a380865c3df07c70734f1025800d9a1916bb0143129f3858905  llama-b11840-bin-ubuntu-vulkan-x64.tar.gz' | sha256sum --check
tar -xzf llama-b11840-bin-ubuntu-vulkan-x64.tar.gz -C b11840-vulkan
```

Use the extracted `llama-server` executable's absolute path below; the archive
may contain a subdirectory. Its `--list-devices` output should show the RX 7900
XT with the Ubuntu Vulkan driver installed. The installer uses automatic GPU
selection rather than a device index.

Reuse the already verified GGUF from the mounted Windows D: drive if Ubuntu
can read it; Linux desktop mount paths vary, and `/mnt/d` is a WSL convention.
Alternatively download the pinned model into Ubuntu:

```sh
curl --fail --location --retry 3 \
  --output "$HOME/.local/share/my-kitchen-ai/Qwen3.5-9B-Q4_K_M.gguf" \
  https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/resolve/3885219b6810b007914f3a7950a8d1b469d598a5/Qwen3.5-9B-Q4_K_M.gguf
```

From the My Kitchen checkout on Ubuntu, run the bounded service installer,
replacing the executable path if the extracted directory differs:

```sh
sudo bash scripts/setup-ubuntu-ai.sh \
  --server "$HOME/.local/share/my-kitchen-ai/b11840-vulkan/llama-server" \
  --model "$HOME/.local/share/my-kitchen-ai/Qwen3.5-9B-Q4_K_M.gguf" \
  --run-as "$(id -un)" --listen 100.94.41.10
```

The installer verifies the model's SHA-256, runtime flags, and user access
before writing a unit. It runs as the supplied non-root user, starts at boot,
binds only the chosen private address, uses alias `assistant`, disables
reasoning, unloads after 3600 seconds idle, and discards prompt/answer logs.
Startup failures retry every 15 seconds, including if Tailscale is still
starting. An update backs up a previous unit created by this installer; an
unknown unit or service override is left untouched. It does not download
anything, modify firewall rules, or change the old AI service.

Restrict Ubuntu's firewall and Tailscale policy to the app server
`100.84.55.120`, then check from the app container that
`http://100.94.41.10:8080/v1/models` advertises `assistant`. Compare the
configured unit with `systemctl cat my-kitchen-ai.service`. To revert this new
installation, disable and stop `my-kitchen-ai.service` and re-enable the saved
old AI service. For an update of this installer's own unit, restore the printed
backup to `/etc/systemd/system/my-kitchen-ai.service`, run
`sudo systemctl daemon-reload`, and restart the service.

## Configure both URLs on the app server

Set these through the app server's deployment environment or hosting settings.
Both production Compose entry files pass them through to the app. Do not
hand-edit repository `.env*` files. For a shell-managed Compose deployment, the
following exports apply to this deployment command; keep equivalent settings
in the server's private deployment configuration for future recreations:

```sh
export LLM_BASE_URL='http://100.100.10.1:8080/v1'
export LLM_FALLBACK_BASE_URL='http://100.100.10.2:8080/v1'
export LLM_MODEL='assistant'
docker compose up -d --build app
```

Use `docker compose -f compose.cloud-db.yaml up -d --build app` instead if that
is the existing deployment. These example URLs represent Ubuntu and Windows,
respectively. They must be reachable from the app container, not just the web
browser. Keep any existing `LLM_API_KEY` configuration; the same key and model
are used for both URLs. When the local servers do not require a key, the app's
default placeholder is sufficient. Changing the environment requires recreating
the app container; a plain `docker compose restart` does not apply new values.

With two distinct URLs and no recent choice, My Kitchen checks both authenticated
`/v1/models` responses concurrently with a two-second probe deadline. It chooses
an endpoint advertising the configured model and remembers a successful choice
for 30 seconds. Within that period, each request checks the preferred endpoint
first and checks the other if the preferred endpoint is unavailable. After the
period expires, both are checked again. A transient connection or server failure
before any response chunk can try the other available endpoint once. A started
answer is never combined with output from a second model. Authentication or
configuration errors still surface as an assistant error. If neither installation
is available, ordinary recipe, pantry, and grocery features continue working.

## Verify each boot scenario

From the app server, check readiness and then try a short assistant request.
The [llama.cpp server API](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)
returns HTTP 200 from `/health` when the model is ready and 503 while loading:

```sh
curl --fail --max-time 3 http://100.100.10.2:8080/health
curl --fail --max-time 3 http://100.100.10.2:8080/v1/models
```

Add an authorization header securely if API keys are configured; `/health`
itself is public. Then check:

1. Windows is running and Ubuntu is offline: chat and a recipe AI operation work.
2. After rebooting into Ubuntu, the same operations work with no app configuration change.
3. With both AI servers stopped, the app reports the assistant unavailable.
4. After starting the model again, the next request recovers automatically.

If startup fails, confirm the model file, device name, free RAM/VRAM, private
adapter address, and available port. If local `/health` works but the app server
cannot reach it, check the firewall, tailnet policy, and routing from the app
container. If `/v1/models` lacks `LLM_MODEL`, fix the alias on that installation.
