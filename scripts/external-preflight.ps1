[CmdletBinding()]
param(
    [int]$BridgePort = 8080,
    [int]$MinecraftPort = 25565,
    [switch]$RequireCamera,
    [switch]$RequireTelegram,
    [switch]$RequireBridge,
    [switch]$RequireMinecraftServer
)

$checks = [System.Collections.Generic.List[object]]::new()

function Add-Check {
    param([string]$Name, [string]$Status, [string]$Detail)
    $checks.Add([pscustomobject]@{ Check = $Name; Status = $Status; Detail = $Detail })
}

function Find-Executable {
    param([string]$Name)
    $command = Get-Command $Name -ErrorAction SilentlyContinue
    if ($null -eq $command) { return $null }
    return $command.Source
}

function Get-ToolVersion {
    param([string]$Path, [string]$Argument)
    if ($null -eq $Path) { return 'missing' }
    $line = & $Path $Argument 2>$null | Select-Object -First 1
    if ([string]::IsNullOrWhiteSpace($line)) { return 'available' }
    return $line.Trim()
}

function Add-AvailabilityCheck {
    param([string]$Name, [bool]$Present, [string]$PresentDetail, [string]$MissingDetail, [bool]$Required)
    if ($Present) {
        Add-Check $Name 'PASS' $PresentDetail
    } elseif ($Required) {
        Add-Check $Name 'BLOCKED' $MissingDetail
    } else {
        Add-Check $Name 'WARN' $MissingDetail
    }
}

function Test-ListeningPort {
    param([int]$Port)
    if ($null -eq (Get-Command Get-NetTCPConnection -ErrorAction SilentlyContinue)) { return $false }
    return $null -ne (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1)
}

$nodePath = Find-Executable 'node'
if ($null -eq $nodePath) {
    Add-Check 'Node.js' 'BLOCKED' 'node was not found in PATH'
} else {
    $nodeVersion = Get-ToolVersion $nodePath '--version'
    if ($nodeVersion -match '^v(\d+)' -and [int]$Matches[1] -ge 22) {
        Add-Check 'Node.js' 'PASS' $nodeVersion
    } else {
        Add-Check 'Node.js' 'BLOCKED' "Node.js 22 or newer is required, found $nodeVersion"
    }
}

$npmPath = Find-Executable 'npm'
if ($null -eq $npmPath) { Add-Check 'npm' 'BLOCKED' 'npm was not found in PATH' }
else { Add-Check 'npm' 'PASS' (Get-ToolVersion $npmPath '--version') }

foreach ($mediaTool in @('ffmpeg', 'ffprobe')) {
    $mediaPath = Find-Executable $mediaTool
    if ($null -eq $mediaPath) { Add-Check $mediaTool 'BLOCKED' "$mediaTool was not found in PATH" }
    else { Add-Check $mediaTool 'PASS' (Get-ToolVersion $mediaPath '-version') }
}

$javaPath = Find-Executable 'java'
if ($null -eq $javaPath) { Add-Check 'Java runtime' 'BLOCKED' 'java was not found in PATH' }
else { Add-Check 'Java runtime' 'PASS' (Get-ToolVersion $javaPath '-version') }

$pnpCommand = Get-Command Get-PnpDevice -ErrorAction SilentlyContinue
if ($null -eq $pnpCommand) {
    Add-AvailabilityCheck 'Physical webcam' $false '' 'Get-PnpDevice is unavailable on this host' $RequireCamera.IsPresent
} else {
    $cameras = @(Get-PnpDevice -Class Camera -PresentOnly -ErrorAction SilentlyContinue)
    $cameraNames = ($cameras | ForEach-Object FriendlyName) -join ', '
    Add-AvailabilityCheck 'Physical webcam' ($cameras.Count -gt 0) $cameraNames 'no present Camera-class PnP device was found' $RequireCamera.IsPresent
}

$bridgeToken = [Environment]::GetEnvironmentVariable('BRIDGE_TOKEN')
$bridgeTokenValid = -not [string]::IsNullOrWhiteSpace($bridgeToken) -and $bridgeToken.Length -ge 32
Add-AvailabilityCheck 'BRIDGE_TOKEN' $bridgeTokenValid 'variable is present and meets the minimum length' 'variable is absent or shorter than 32 characters' $RequireBridge.IsPresent

$telegramToken = [Environment]::GetEnvironmentVariable('TELEGRAM_BOT_TOKEN')
Add-AvailabilityCheck 'TELEGRAM_BOT_TOKEN' (-not [string]::IsNullOrWhiteSpace($telegramToken)) 'variable is present' 'variable is absent' $RequireTelegram.IsPresent

$bridgeUrl = [Environment]::GetEnvironmentVariable('TGVOICE_BRIDGE_URL')
if ([string]::IsNullOrWhiteSpace($bridgeUrl)) { Add-Check 'TGVOICE_BRIDGE_URL' 'WARN' 'variable is absent, Minecraft will use http://127.0.0.1:8080' }
else { Add-Check 'TGVOICE_BRIDGE_URL' 'PASS' $bridgeUrl }

$minecraftBridgeToken = [Environment]::GetEnvironmentVariable('TGVOICE_BRIDGE_TOKEN')
Add-AvailabilityCheck 'TGVOICE_BRIDGE_TOKEN' (-not [string]::IsNullOrWhiteSpace($minecraftBridgeToken) -and $minecraftBridgeToken.Length -ge 32) 'variable is present and meets the minimum length' 'variable is absent or shorter than 32 characters' $RequireMinecraftServer.IsPresent

$bridgeListening = Test-ListeningPort $BridgePort
Add-AvailabilityCheck "Bridge TCP port $BridgePort" $bridgeListening 'a listener is present' 'no listener is present' $RequireBridge.IsPresent

$minecraftListening = Test-ListeningPort $MinecraftPort
Add-AvailabilityCheck "Minecraft TCP port $MinecraftPort" $minecraftListening 'a listener is present' 'no listener is present' $RequireMinecraftServer.IsPresent

$checks | Format-Table -AutoSize
$blocked = @($checks | Where-Object Status -eq 'BLOCKED')
if ($blocked.Count -gt 0) {
    Write-Output "Preflight blocked checks: $($blocked.Count)"
    exit 1
}

Write-Output 'Preflight passed'
exit 0
