#requires -Version 5.1
<#
  Render a UTF-8 text file on paper with the Windows spooler.

  Two modes:
    - Default: send the text to a printer (the default queue unless -Printer).
    - -PreviewPath: render the exact same layout to PNG page images instead of
      printing, so the layout can be inspected without wasting paper.

  Layout options mirror the plugin settings: paper size, font, size, margins,
  line spacing and an optional page footer ("第 N 页 / 共 M 页").

  Output (stdout) is one status line:
    printed:<pages>:<printer>       success
    preview:<pages>                 preview written
  Diagnostics go to stderr, exit code 0 on success, 1 on failure, 2 bad printer.
#>
param(
  [Parameter(Mandatory = $true)][string]$File,
  [string]$Printer = '',
  [string]$FontName = 'Microsoft YaHei',
  [double]$FontSize = 10.5,
  [int]$MarginMm = 12,
  [string]$PreviewPath = '',
  [string]$PaperSize = 'A4',
  [double]$LineSpacing = 1.45,
  [int]$Footer = 1
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
Add-Type -AssemblyName System.Drawing

# Paper geometry, both in hundredths of an inch (spooler) and at 96 dpi
# (preview bitmap): A4, A5 and US Letter.
$paperWidthMm = 210.0
$paperHeightMm = 297.0
$paperWidthHundredths = 827
$paperHeightHundredths = 1169
switch ($PaperSize.ToUpperInvariant()) {
  'A5' {
    $paperWidthMm = 148.0; $paperHeightMm = 210.0
    $paperWidthHundredths = 583; $paperHeightHundredths = 827
  }
  'LETTER' {
    $paperWidthMm = 215.9; $paperHeightMm = 279.4
    $paperWidthHundredths = 850; $paperHeightHundredths = 1100
  }
  default { }
}

$script:text = [System.IO.File]::ReadAllText($File, [System.Text.Encoding]::UTF8)
$script:font = New-Object System.Drawing.Font(
  $FontName,
  [single]$FontSize,
  [System.Drawing.FontStyle]::Regular,
  [System.Drawing.GraphicsUnit]::Point
)
$script:lineFactor = if ($LineSpacing -ge 1 -and $LineSpacing -le 2.5) { $LineSpacing } else { 1.45 }
$script:showFooter = ($Footer -ne 0)

# Greedy character wrapping. Characters (not words) keep CJK and URLs intact on
# one line and make the width measurement exact for mixed scripts.
function Measure-WrappedLines {
  param([double]$Width)
  $lines = New-Object 'System.Collections.Generic.List[string]'
  $bitmap = New-Object System.Drawing.Bitmap 4, 4
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  try {
    foreach ($paragraph in ($script:text -split "`n")) {
      $para = $paragraph -replace "`r", ''
      if ($para.Length -eq 0) { $lines.Add(''); continue }
      $current = ''
      foreach ($char in $para.ToCharArray()) {
        $candidate = $current + $char
        if ($current.Length -gt 0 -and $graphics.MeasureString($candidate, $script:font).Width -gt $Width) {
          $lines.Add($current)
          $current = [string]$char
        } else {
          $current = $candidate
        }
      }
      if ($current.Length -gt 0) { $lines.Add($current) }
    }
  } finally {
    $graphics.Dispose()
    $bitmap.Dispose()
  }
  return , $lines.ToArray()
}

function Format-Footer {
  param([int]$Page, [int]$Total)
  return "第 $Page 页 / 共 $Total 页"
}

if ($PreviewPath -ne '') {
  $pageWidth = [int][Math]::Round($paperWidthMm * 96.0 / 25.4)
  $pageHeight = [int][Math]::Round($paperHeightMm * 96.0 / 25.4)
  $marginPx = [int][Math]::Round($MarginMm * 96.0 / 25.4)
  $lines = Measure-WrappedLines -Width ($pageWidth - 2 * $marginPx)
  $probe = New-Object System.Drawing.Bitmap 4, 4
  $probeGraphics = [System.Drawing.Graphics]::FromImage($probe)
  $lineHeight = [single]($script:font.GetHeight($probeGraphics) * $script:lineFactor)
  $probeGraphics.Dispose()
  $probe.Dispose()
  $footerHeight = if ($script:showFooter) { [int][Math]::Round($lineHeight * 1.6) } else { 0 }
  $usable = $pageHeight - 2 * $marginPx - $footerHeight
  $perPage = [Math]::Max(1, [int][Math]::Floor($usable / $lineHeight))
  $pageCount = [Math]::Max(1, [int][Math]::Ceiling($lines.Count / [double]$perPage))
  $directory = [System.IO.Path]::GetDirectoryName([System.IO.Path]::GetFullPath($PreviewPath))
  if ($directory -ne '' -and -not [System.IO.Directory]::Exists($directory)) {
    [System.IO.Directory]::CreateDirectory($directory) | Out-Null
  }
  for ($page = 0; $page -lt $pageCount; $page++) {
    $bitmap = New-Object System.Drawing.Bitmap $pageWidth, $pageHeight
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.Clear([System.Drawing.Color]::White)
    $graphics.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $graphics.DrawRectangle([System.Drawing.Pens]::LightGray, $marginPx, $marginPx, ($pageWidth - 2 * $marginPx), ($pageHeight - 2 * $marginPx))
    $y = [single]$marginPx
    $start = $page * $perPage
    $end = [Math]::Min($lines.Count, $start + $perPage)
    for ($i = $start; $i -lt $end; $i++) {
      $graphics.DrawString($lines[$i], $script:font, [System.Drawing.Brushes]::Black, [single]$marginPx, $y)
      $y += $lineHeight
    }
    if ($script:showFooter) {
      $caption = Format-Footer -Page ($page + 1) -Total $pageCount
      $footerY = $pageHeight - $marginPx - $lineHeight
      $graphics.DrawString($caption, $script:font, [System.Drawing.Brushes]::Gray, [single]$marginPx, $footerY)
    }
    $graphics.Dispose()
    $path = if ($pageCount -eq 1) {
      $PreviewPath
    } else {
      $stem = $PreviewPath -replace '\.png$', ''
      $stem + '-' + ($page + 1) + '.png'
    }
    $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    $bitmap.Dispose()
  }
  Write-Output ("preview:" + $pageCount)
  exit 0
}

$document = New-Object System.Drawing.Printing.PrintDocument
$document.DocumentName = 'DSH printer-chat'
$document.DefaultPageSettings.PaperSize = New-Object System.Drawing.Printing.PaperSize(
  $PaperSize, $paperWidthHundredths, $paperHeightHundredths
)
if ($Printer -ne '') {
  $document.PrinterSettings.PrinterName = $Printer
  if (-not $document.PrinterSettings.IsValid) {
    [Console]::Error.WriteLine('invalid printer: ' + $Printer)
    exit 2
  }
}
$inchMargin = [int][Math]::Round($MarginMm * 100.0 / 25.4)
$document.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins($inchMargin, $inchMargin, $inchMargin, $inchMargin)

$state = @{ index = 0; lines = $null; pages = 0; pageCount = 0 }
# Never name the event parameters `$args`: PowerShell fills the automatic `$args`
# array there, so `$args.Graphics` resolves to nothing and the page draws with a
# null Graphics.
$document.add_PrintPage({
  param($sender, $eventArgs)
  $graphics = $eventArgs.Graphics
  $bounds = $eventArgs.MarginBounds
  $state.pages++
  if ($null -eq $state.lines) {
    $state.lines = Measure-WrappedLines -Width $bounds.Width
    $probe = New-Object System.Drawing.Bitmap 4, 4
    $probeGraphics = [System.Drawing.Graphics]::FromImage($probe)
    $lineHeight = [single]($script:font.GetHeight($probeGraphics) * $script:lineFactor)
    $probeGraphics.Dispose()
    $probe.Dispose()
    $available = $bounds.Height
    if ($script:showFooter) { $available -= [int][Math]::Round($lineHeight * 1.6) }
    $perPage = [Math]::Max(1, [int][Math]::Floor($available / $lineHeight))
    $state.pageCount = [Math]::Max(1, [int][Math]::Ceiling($state.lines.Count / [double]$perPage))
    $state.perPage = $perPage
  }
  $lineHeight = [single]($script:font.GetHeight($graphics) * $script:lineFactor)
  $y = [single]$bounds.Top
  while ($state.index -lt $state.lines.Count -and ($y + $lineHeight) -le ($bounds.Bottom + 1)) {
    $graphics.DrawString($state.lines[$state.index], $script:font, [System.Drawing.Brushes]::Black, [single]$bounds.Left, $y)
    $state.index++
    $y += $lineHeight
  }
  if ($script:showFooter) {
    $caption = Format-Footer -Page $state.pages -Total $state.pageCount
    $footerY = [single]($bounds.Bottom - $lineHeight * 0.2)
    $graphics.DrawString($caption, $script:font, [System.Drawing.Brushes]::Gray, [single]$bounds.Left, $footerY)
  }
  $eventArgs.HasMorePages = ($state.index -lt $state.lines.Count)
})

try {
  $document.Print()
} catch {
  [Console]::Error.WriteLine('print failed: ' + $_.Exception.Message)
  exit 1
}
Write-Output ('printed:' + $state.pages + ':' + $document.PrinterSettings.PrinterName)
exit 0
