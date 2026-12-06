# Controls this PC's existing current-user AI task without changing its settings.
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Pause', 'Resume')]
    [string] $Action,

    [switch] $Quiet
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$taskName = 'My Kitchen AI (llama.cpp)'
$installRoot = 'D:\tools\MyKitchenAI'
$serverPath = Join-Path $installRoot 'b11840-vulkan\llama-server.exe'
$modelPath = Join-Path $installRoot 'models\Qwen3.5-9B-Q4_K_M.gguf'
$listenAddress = '100.87.10.118'
$listenerAddresses = @($listenAddress, '0.0.0.0', '::')
$port = 8080
$modelAlias = 'assistant'
$activeTaskStates = @('Running', 'Queued')
$controlMutex = $null
$ownsMutex = $false
$exitCode = 0

function Split-CommandArguments([string] $Text) {
    # Tokenize only; never evaluate Task Scheduler or process command lines.
    $position = 0
    foreach ($token in [regex]::Matches($Text, '"[^"]*"|[^\s"]+')) {
        if ($Text.Substring($position, $token.Index - $position).Trim().Length -ne 0) {
            throw 'The AI command line could not be verified.'
        }
        if ($token.Index -gt 0 -and -not [char]::IsWhiteSpace($Text[$token.Index - 1])) {
            throw 'The AI command line could not be verified.'
        }
        $position = $token.Index + $token.Length
        $token.Value.Trim('"')
    }
    if ($Text.Substring($position).Trim().Length -ne 0) {
        throw 'The AI command line could not be verified.'
    }
}

function Get-VerifiedTask {
    $task = Get-ScheduledTask -TaskName $taskName -TaskPath '\'
    $actions = @($task.Actions)
    $expectedShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    if ($actions.Count -ne 1 -or $actions[0].Execute -ine $expectedShell) {
        throw 'The AI scheduled task has changed. Check its configuration before continuing.'
    }
    $expected = @{
        '-NoLogo' = $true; '-NoProfile' = $true; '-NonInteractive' = $true
        '-WindowStyle' = 'Hidden'; '-ExecutionPolicy' = 'Bypass'
        '-File' = (Join-Path $installRoot 'start-windows-ai.ps1')
        '-ServerPath' = $serverPath; '-ModelPath' = $modelPath
        '-ListenAddress' = $listenAddress; '-ModelAlias' = $modelAlias
        '-Device' = 'auto'; '-Port' = $port.ToString()
        '-ContextSize' = '8192'; '-IdleSeconds' = '3600'
    }
    $tokens = @(Split-CommandArguments $actions[0].Arguments)
    $arguments = @{}
    for ($index = 0; $index -lt $tokens.Count; $index++) {
        $name = $tokens[$index]
        if ($arguments.ContainsKey($name)) { throw 'The AI task contains duplicate arguments.' }
        if ($expected[$name] -is [bool]) {
            $arguments[$name] = $true
        }
        else {
            $index++
            if ($index -ge $tokens.Count) { throw 'The AI task contains an incomplete argument.' }
            $arguments[$name] = $tokens[$index]
        }
    }
    if ($arguments.Count -ne $expected.Count) { throw 'The AI scheduled task has unexpected arguments.' }
    foreach ($name in $expected.Keys) {
        if (-not $arguments.ContainsKey($name) -or $arguments[$name] -ine $expected[$name]) {
            throw 'The AI scheduled task has changed. Check its configuration before continuing.'
        }
    }
    return $task
}

function Get-AiProcesses {
    foreach ($process in Get-CimInstance Win32_Process -Filter "Name = 'llama-server.exe'") {
        if ($process.ExecutablePath -ine $serverPath -or [string]::IsNullOrEmpty($process.CommandLine)) {
            continue
        }
        $tokens = @(Split-CommandArguments $process.CommandLine)
        $values = @{}
        for ($index = 1; $index -lt $tokens.Count; $index++) {
            $name = $tokens[$index]
            if ($name -notin @('--model', '--host', '--port', '--alias')) { continue }
            if ($values.ContainsKey($name) -or $index + 1 -ge $tokens.Count) {
                throw 'A llama-server process has ambiguous identity arguments.'
            }
            $index++
            $values[$name] = $tokens[$index]
        }
        if ($values['--model'] -ieq $modelPath -and $values['--host'] -eq $listenAddress -and
            $values['--port'] -eq $port.ToString() -and $values['--alias'] -eq $modelAlias) {
            $process
        }
        elseif ($values['--host'] -in $listenerAddresses -and $values['--port'] -eq $port.ToString()) {
            throw 'A different llama-server is configured for the AI address and port. It was left untouched.'
        }
    }
}

function Get-AiListeners {
    Get-NetTCPConnection -State Listen | Where-Object {
        $_.LocalPort -eq $port -and $_.LocalAddress -in $listenerAddresses
    }
}

function Assert-PortOwnership([object[]] $Processes) {
    $ownedIds = @($Processes | ForEach-Object { [int] $_.ProcessId })
    foreach ($listener in Get-AiListeners) {
        if ([int] $listener.OwningProcess -notin $ownedIds) {
            throw 'Another program is using the AI address and port. It was left untouched.'
        }
    }
    if ($Processes.Count -gt 1) { throw 'More than one matching AI server is running. No process was stopped.' }
}

function Stop-VerifiedAiProcess($Identity) {
    $current = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + [int] $Identity.ProcessId)
    if ($null -eq $current) { return }
    if ($current.CreationDate -ne $Identity.CreationDate -or $current.ExecutablePath -ine $serverPath -or
        $current.CommandLine -cne $Identity.CommandLine) {
        throw 'The AI process changed before it could be stopped. No replacement process was stopped.'
    }
    $nativeProcess = Get-Process -Id $Identity.ProcessId -ErrorAction SilentlyContinue
    if ($null -eq $nativeProcess) { return }
    if ($nativeProcess.Path -ine $serverPath -or
        [Math]::Abs(($nativeProcess.StartTime.ToUniversalTime() - $Identity.CreationDate.ToUniversalTime()).TotalMilliseconds) -gt 1) {
        throw 'The AI process identity could not be confirmed. No replacement process was stopped.'
    }
    Stop-Process -InputObject $nativeProcess -Force
}

function Show-ControlDialog([string] $Message, [string] $Icon) {
    if ($Quiet) { return }
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show($Message, 'My Kitchen AI', 'OK', $Icon) > $null
}

function Read-LocalAiJson([string] $Path) {
    $request = [System.Net.HttpWebRequest]::Create('http://' + $listenAddress + ':' + $port + $Path)
    $request.Proxy = $null
    $request.Timeout = 2000
    $request.ReadWriteTimeout = 2000
    $request.KeepAlive = $false
    $response = $null
    $reader = $null
    try {
        $response = $request.GetResponse()
        $reader = [System.IO.StreamReader]::new($response.GetResponseStream())
        return ($reader.ReadToEnd() | ConvertFrom-Json)
    }
    finally {
        if ($null -ne $reader) { $reader.Dispose() }
        if ($null -ne $response) { $response.Dispose() }
    }
}

try {
    $controlMutex = [System.Threading.Mutex]::new($false, 'Local\MyKitchenAI-Control')
    try { $ownsMutex = $controlMutex.WaitOne(0) }
    catch [System.Threading.AbandonedMutexException] { $ownsMutex = $true }
    if (-not $ownsMutex) { throw 'Another AI pause or resume is already in progress.' }

    $task = Get-VerifiedTask
    $processes = @(Get-AiProcesses)
    Assert-PortOwnership $processes
    if ($Action -eq 'Pause') {
        # Disabling first prevents the task's one-minute failure restart.
        Disable-ScheduledTask -InputObject $task > $null
        $disabledTask = Get-VerifiedTask
        if ($disabledTask.Settings.Enabled) { throw 'The AI task could not be disabled.' }
        if ($task.State -in $activeTaskStates -or $disabledTask.State -in $activeTaskStates) {
            Stop-ScheduledTask -InputObject $disabledTask
        }
        $deadline = [DateTime]::UtcNow.AddSeconds(15)
        do {
            $processes = @(Get-AiProcesses)
            Assert-PortOwnership $processes
            foreach ($process in $processes) { Stop-VerifiedAiProcess $process }
            $task = Get-VerifiedTask
            if ($task.Settings.Enabled) { throw 'The AI task became enabled during pause.' }
            if ($task.State -notin $activeTaskStates -and @(Get-AiProcesses).Count -eq 0 -and @(Get-AiListeners).Count -eq 0) {
                break
            }
            if ([DateTime]::UtcNow -ge $deadline) { throw 'The AI server did not stop before the deadline. Check Task Scheduler.' }
            Start-Sleep -Milliseconds 250
        } while ($true)
        $message = 'My Kitchen AI is paused. Its model is stopped and automatic startup is disabled. Resume it after gaming.'
    }
    else {
        if ($processes.Count -gt 0 -and $task.State -notin $activeTaskStates) {
            throw 'The AI server is running outside its scheduled task. Pause it first, then resume.'
        }
        Enable-ScheduledTask -InputObject $task > $null
        $task = Get-VerifiedTask
        if (-not $task.Settings.Enabled) { throw 'The AI task could not be enabled.' }
        if ($task.State -notin $activeTaskStates) { Start-ScheduledTask -InputObject $task }
        $deadline = [DateTime]::UtcNow.AddSeconds(150)
        do {
            $processes = @(Get-AiProcesses)
            Assert-PortOwnership $processes
            $task = Get-VerifiedTask
            if (-not $task.Settings.Enabled) { throw 'The AI task became disabled during resume.' }
            if ($task.State -eq 'Running' -and $processes.Count -eq 1 -and @(Get-AiListeners).Count -gt 0) {
                try {
                    $health = Read-LocalAiJson '/health'
                    $models = Read-LocalAiJson '/v1/models'
                    if ($health.status -eq 'ok' -and $modelAlias -in @($models.data | ForEach-Object { $_.id })) {
                        break
                    }
                }
                catch { } # A loading model is temporarily unavailable; retry until the deadline.
            }
            if ([DateTime]::UtcNow -ge $deadline) { throw 'AI startup did not become ready within 150 seconds. Check Task Scheduler, Tailscale, and available memory.' }
            Start-Sleep -Seconds 1
        } while ($true)
        $message = 'My Kitchen AI is ready. Automatic startup and the one-hour idle unload are enabled.'
    }
    [Console]::WriteLine($message)
    Show-ControlDialog $message 'Information'
}
catch {
    $exitCode = 1
    $message = 'My Kitchen AI control failed: ' + $_.Exception.Message
    [Console]::Error.WriteLine($message)
    Show-ControlDialog $message 'Error'
}
finally {
    if ($ownsMutex) { $controlMutex.ReleaseMutex() }
    if ($null -ne $controlMutex) { $controlMutex.Dispose() }
}

exit $exitCode
