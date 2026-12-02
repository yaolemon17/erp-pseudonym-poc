# Make a Big5 (CP950) copy of the generated UTF-8 CSV, for testing the page's Big5 auto-detection.
# Usage (from repo root): powershell -NoProfile -ExecutionPolicy Bypass -File tools/make_big5_copy.ps1
$ErrorActionPreference = 'Stop'
$dataDir = Join-Path $PSScriptRoot '..\data'
$src = Get-ChildItem -LiteralPath $dataDir -Filter '*.csv' | Where-Object { $_.Name -notlike '*_Big5.csv' } | Select-Object -First 1
if (-not $src) { throw 'No source CSV found in data folder' }
$dst = Join-Path $src.DirectoryName ($src.BaseName + '_Big5.csv')
Write-Output ('src = ' + $src.FullName)
Write-Output ('dst = ' + $dst)
$text = [IO.File]::ReadAllText($src.FullName, [Text.Encoding]::UTF8)
if ($text.Length -gt 0 -and $text[0] -eq [char]0xFEFF) { $text = $text.Substring(1) }  # Big5 has no BOM
$big5 = [Text.Encoding]::GetEncoding(950)
$bytes = $big5.GetBytes($text)
[IO.File]::WriteAllBytes($dst, $bytes)
$back = $big5.GetString($bytes)
Write-Output ('roundtrip_equal = ' + ($back -eq $text))
