<#
One-click PowerShell starter for rclone-dashboard

Usage examples:
  Double-click in Explorer (calls via start-dashboard.bat recommended)
  From PowerShell:
    .\start-dashboard.ps1 -Port 3002 -Watchdog -AuthUser admin -AuthPass s3cret
    .\start-dashboard.ps1 -Port 3002 -Background
#>

param(
  [int]$Port = 3002,
  [switch]$Watchdog,
  [string]$AuthUser = "",
  [string]$AuthPass = "",
  [switch]$Background
)

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
Push-Location $scriptDir

# export environment variables for this process
$env:PORT = $Port.ToString()
if ($Watchdog.IsPresent) { $env:WATCHDOG_ENABLED = '1' } else { Remove-Item Env:WATCHDOG_ENABLED -ErrorAction SilentlyContinue }
if ($AuthUser) { $env:AUTH_USER = $AuthUser } else { Remove-Item Env:AUTH_USER -ErrorAction SilentlyContinue }
if ($AuthPass) { $env:AUTH_PASS = $AuthPass } else { Remove-Item Env:AUTH_PASS -ErrorAction SilentlyContinue }

Write-Host "Starting rclone-dashboard on port $env:PORT (watchdog: $($Watchdog.IsPresent))"

if ($Background.IsPresent) {
  # launch in a new cmd window and keep it open so logs are visible
  Start-Process -FilePath 'cmd.exe' -ArgumentList "/k npm start" -WorkingDirectory $scriptDir
  Write-Host "Launched in new window (background)."
} else {
  npm start
}

Pop-Location
