#requires -Version 5.1
<#
  Enumerate the Windows print queues as compact JSON on stdout:

    { "default": "<queue or empty>", "printers": [ { "name", "status", "port", "driver", "shared" } ] }

  Get-Printer is the primary source; the registry is the fallback for hosts
  where the PrintManagement module or the WMI provider is unavailable. The
  default queue is read from HKCU (Get-Printer does not expose it).
#>
param([string]$Printer = '')

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

function Get-DefaultPrinterName {
  try {
    $windows = Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Windows' -ErrorAction Stop
    if ($null -ne $windows.Device -and $windows.Device -ne '') {
      return [string](($windows.Device -split ',')[0])
    }
  } catch {
    # No user default: the spooler will fall back to its own default.
  }
  return ''
}

$default = Get-DefaultPrinterName
$entries = New-Object 'System.Collections.Generic.List[object]'

try {
  $queues = @(Get-Printer -ErrorAction Stop)
  foreach ($queue in $queues) {
    $entries.Add([pscustomobject]@{
      name   = [string]$queue.Name
      status = [int]$queue.PrinterStatus
      port   = [string]$queue.PortName
      driver = [string]$queue.DriverName
      shared = [bool]$queue.Shared
    })
  }
} catch {
  $root = 'HKLM:\SYSTEM\CurrentControlSet\Control\Print\Printers'
  foreach ($key in @(Get-ChildItem -Path $root -ErrorAction Stop)) {
    $value = Get-ItemProperty -Path $key.PSPath
    $entries.Add([pscustomobject]@{
      name   = [string]$key.PSChildName
      status = [int]$value.Status
      port   = [string]$value.Port
      driver = [string]$value.'Printer Driver'
      shared = [bool]($value.ShareName)
    })
  }
}

# A single selected queue wins over the user default.
if ($Printer -ne '') {
  $hit = $entries | Where-Object { $_.name -eq $Printer } | Select-Object -First 1
  if ($null -ne $hit) { $default = $hit.name }
}

$payload = [pscustomobject]@{
  default  = $default
  printers = @($entries.ToArray())
}

# -Compress keeps the whole answer on one stdout line; the caller parses JSON.
Write-Output ($payload | ConvertTo-Json -Depth 4 -Compress)
exit 0
