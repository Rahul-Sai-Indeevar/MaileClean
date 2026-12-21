# Build store-ready packages for Email Clean.
# Usage: powershell -ExecutionPolicy Bypass -File .\build.ps1
#
# Outputs:
#   dist/email-clean-chrome-v<version>.zip   Chrome Web Store
#   dist/email-clean-edge-v<version>.zip     Microsoft Edge Add-ons (same package)
#   dist/email-clean-firefox-v<version>.zip  Firefox Add-ons (AMO)
#   dist/email-clean-firefox-v<version>-source.zip  AMO source-code upload
#   dist/chrome-unpacked/                    load unpacked in Chrome
#   dist/edge-unpacked/                      load unpacked in Edge
#   dist/firefox-unpacked/                   load temporary add-on in Firefox

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

$manifest = Get-Content (Join-Path $root 'manifest.json') -Raw | ConvertFrom-Json
$version = $manifest.version
$dist = Join-Path $root 'dist'

if (-not (Test-Path $dist)) { New-Item -ItemType Directory -Path $dist | Out-Null }

$sourceFiles = @(
  'background.js',
  'content.js',
  'popup.html',
  'popup.js',
  'options.html',
  'options.js',
  'PRIVACY.md',
  'LICENSE'
)

function Write-JsonFile($object, $path) {
  $json = $object | ConvertTo-Json -Depth 20
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($path, $json, $utf8)
}

function New-Stage($name) {
  $stage = Join-Path $dist "$name-unpacked"
  if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
  New-Item -ItemType Directory -Path $stage | Out-Null

  foreach ($file in $sourceFiles) {
    Copy-Item (Join-Path $root $file) (Join-Path $stage $file)
  }
  Copy-Item (Join-Path $root 'icons') (Join-Path $stage 'icons') -Recurse
  return $stage
}

function New-Zip($stage, $zipName) {
  $zip = Join-Path $dist $zipName
  if (Test-Path $zip) { Remove-Item $zip -Force }

  # Compress-Archive writes backslash entry names on Windows PowerShell 5.1.
  # AMO rejects those, so create the ZIP explicitly with forward-slash entries.
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $stream = [System.IO.File]::Open($zip, [System.IO.FileMode]::CreateNew)
  try {
    $archive = New-Object System.IO.Compression.ZipArchive(
      $stream,
      [System.IO.Compression.ZipArchiveMode]::Create,
      $true
    )
    try {
      Get-ChildItem -Path $stage -Recurse -File | ForEach-Object {
        $relative = $_.FullName.Substring($stage.Length) -replace '^[\\/]+', ''
        $entryName = $relative -replace '\\', '/'
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
          $archive,
          $_.FullName,
          $entryName,
          [System.IO.Compression.CompressionLevel]::Optimal
        ) | Out-Null
      }
    } finally {
      $archive.Dispose()
    }
  } finally {
    $stream.Dispose()
  }
  return $zip
}

# Chrome and Edge use the MV3 service worker and no Gecko metadata.
# manifest.json at the repo root is intentionally a valid Chromium manifest, so
# loading the repo folder directly does not trigger MV2 background warnings.
$chromeManifest = $manifest | ConvertTo-Json -Depth 20 | ConvertFrom-Json
$chromeStage = New-Stage 'chrome'
Write-JsonFile $chromeManifest (Join-Path $chromeStage 'manifest.json')
$chromeZip = New-Zip $chromeStage "email-clean-chrome-v$version.zip"

# Edge accepts the same Chromium MV3 package. Keep a separate unpacked folder so
# it is obvious which folder to load in edge://extensions.
$edgeStage = New-Stage 'edge'
Write-JsonFile $chromeManifest (Join-Path $edgeStage 'manifest.json')
$edgeZip = New-Zip $edgeStage "email-clean-edge-v$version.zip"

# Firefox runs background scripts as an event page instead of a service worker.
$firefoxSettings = Get-Content (Join-Path $root 'firefox-settings.json') -Raw | ConvertFrom-Json
$firefoxManifest = $manifest | ConvertTo-Json -Depth 20 | ConvertFrom-Json
$firefoxManifest.background = $firefoxSettings.background
$firefoxManifest | Add-Member -NotePropertyName browser_specific_settings -NotePropertyValue $firefoxSettings.browser_specific_settings -Force
# Firefox does not apply DNR header rewrites to extension-originated requests;
# local AI there relies on Ollama's OLLAMA_ORIGINS setting instead.
$firefoxManifest.permissions = @($firefoxManifest.permissions | Where-Object { $_ -ne 'declarativeNetRequest' })
$firefoxStage = New-Stage 'firefox'
Write-JsonFile $firefoxManifest (Join-Path $firefoxStage 'manifest.json')
$firefoxZip = New-Zip $firefoxStage "email-clean-firefox-v$version.zip"

# AMO source-code upload: readable sources plus the script that reproduces the
# Firefox package. This is separate from the installable add-on ZIP.
$reviewSourceFiles = @(
  'manifest.json',
  'firefox-settings.json',
  'background.js',
  'content.js',
  'popup.html',
  'popup.js',
  'options.html',
  'options.js',
  'build.ps1',
  'SOURCE_BUILD.md',
  'README.md',
  'PRIVACY.md',
  'LICENSE'
)
$sourceStage = Join-Path $dist 'source-unpacked'
if (Test-Path $sourceStage) { Remove-Item $sourceStage -Recurse -Force }
New-Item -ItemType Directory -Path $sourceStage | Out-Null
foreach ($file in $reviewSourceFiles) {
  Copy-Item (Join-Path $root $file) (Join-Path $sourceStage $file)
}
Copy-Item (Join-Path $root 'icons') (Join-Path $sourceStage 'icons') -Recurse
$sourceZip = New-Zip $sourceStage "email-clean-firefox-v$version-source.zip"
Remove-Item $sourceStage -Recurse -Force

Write-Host "Built Chrome package:  $chromeZip"
Write-Host "Built Edge package:    $edgeZip"
Write-Host "Built Firefox package: $firefoxZip"
Write-Host "Firefox source ZIP:     $sourceZip"
Write-Host "Chrome unpacked:       $chromeStage"
Write-Host "Edge unpacked:         $edgeStage"
Write-Host "Firefox unpacked:      $firefoxStage"
Write-Host ''
Write-Host 'Upload URLs:'
Write-Host '  Chrome:  https://chrome.google.com/webstore/devconsole'
Write-Host '  Edge:    https://partner.microsoft.com/dashboard/microsoftedge'
Write-Host '  Firefox: https://addons.mozilla.org/developers/'
