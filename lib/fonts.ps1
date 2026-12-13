# List the font families installed for the current user and all users.
# Emitted as one JSON array of strings so the host can hand it to the UI.

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$families = [System.Drawing.FontFamily]::Families |
  ForEach-Object { $_.Name } |
  Sort-Object -Unique

ConvertTo-Json -InputObject @($families) -Compress
