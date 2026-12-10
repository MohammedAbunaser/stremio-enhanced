$ErrorActionPreference = 'Stop'

$releaseUrl = 'https://github.com/MohammedAbunaser/stremio-enhanced/releases/latest/download/Stremio-Enhanced-Windows.zip'
$tempRoot = Join-Path $env:TEMP ('stremio-enhanced-install-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$zipFile = Join-Path $tempRoot 'Stremio-Enhanced-Windows.zip'
$extractDir = Join-Path $tempRoot 'extracted'

try {
    New-Item -ItemType Directory -Path $extractDir -Force | Out-Null
    Write-Host '[..] Downloading latest Stremio Enhanced release from GitHub...' -ForegroundColor Cyan
    Invoke-WebRequest -Uri $releaseUrl -OutFile $zipFile -UseBasicParsing

    Write-Host '[..] Extracting package...' -ForegroundColor Cyan
    Expand-Archive -Path $zipFile -DestinationPath $extractDir -Force

    $localInstaller = Join-Path $extractDir 'install-local.ps1'
    if (!(Test-Path $localInstaller)) {
        throw 'Downloaded release package is missing install-local.ps1.'
    }

    & powershell -NoProfile -ExecutionPolicy Bypass -File $localInstaller
} finally {
    if (Test-Path $tempRoot) {
        Remove-Item $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}
