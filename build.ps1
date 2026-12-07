# Build a Chrome Web Store upload package for Email Clean.
# Usage: powershell -ExecutionPolicy Bypass -File .\build.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

$manifest = Get-Content (Join-Path $root 'manifest.json') -Raw | ConvertFrom-Json
$version = $manifest.version
$dist = Join-Path $root 'dist'
$stage = Join-Path $env:TEMP "email-clean-build-$version"
$zip = Join-Path $dist "email-clean-v$version.zip"

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null
New-Item -ItemType Directory -Path $dist -Force | Out-Null
if (Test-Path $zip) { Remove-Item $zip -Force }

$files = @(
  'manifest.json',
  'background.js',
  'content.js',
  'popup.html',
  'popup.js',
  'options.html',
  'options.js'
)

foreach ($file in $files) {
  Copy-Item (Join-Path $root $file) (Join-Path $stage $file)
}
Copy-Item (Join-Path $root 'icons') (Join-Path $stage 'icons') -Recurse

Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip -CompressionLevel Optimal
Remove-Item $stage -Recurse -Force

Write-Host "Built $zip"
Write-Host 'Upload this ZIP at https://chrome.google.com/webstore/devconsole'
