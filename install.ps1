$ErrorActionPreference = 'Stop'

Write-Host ""
Write-Host "=========================================" -ForegroundColor Cyan
Write-Host "     Stremio Enhanced - Windows Setup    " -ForegroundColor Cyan
Write-Host "=========================================" -ForegroundColor Cyan
Write-Host ""

$stremioDir = Join-Path $env:LOCALAPPDATA "Programs\Stremio"
$installDir = Join-Path $env:LOCALAPPDATA "Programs\Stremio_Enhanced"

# 1. Verify Stremio 5 Desktop is installed
if (!(Test-Path (Join-Path $stremioDir "stremio-shell-ng.exe")) -and !(Test-Path (Join-Path $stremioDir "libmpv-2.dll"))) {
    Write-Host "[!] Official Stremio 5 Desktop was not found in:" -ForegroundColor Yellow
    Write-Host "    $stremioDir" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "Please install Stremio 5 Desktop from https://www.stremio.com/downloads first, then re-run this installer." -ForegroundColor White
    Start-Process "https://www.stremio.com/downloads"
    return
}

# 2. Detect Node.js 22+ (or install LTS via winget)
$nodeExe = $null
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCmd -and (Test-Path $nodeCmd.Source)) {
    $nodeExe = $nodeCmd.Source
} elseif (Test-Path "C:\Program Files\nodejs\node.exe") {
    $nodeExe = "C:\Program Files\nodejs\node.exe"
}

if (!$nodeExe) {
    Write-Host "[!] Node.js was not found. Installing Node.js LTS via winget..." -ForegroundColor Yellow
    $winget = Get-Command winget -ErrorAction SilentlyContinue
    if ($winget) {
        & winget install --id OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements
        if (Test-Path "C:\Program Files\nodejs\node.exe") {
            $nodeExe = "C:\Program Files\nodejs\node.exe"
        }
    }
}

if (!$nodeExe) {
    Write-Host "[X] Could not find or install Node.js automatically." -ForegroundColor Red
    Write-Host "    Please install Node.js 22+ from https://nodejs.org and re-run this installer." -ForegroundColor White
    Start-Process "https://nodejs.org"
    return
}

$ffmpegCmd = Get-Command ffmpeg -ErrorAction SilentlyContinue
Write-Host "[OK] Stremio Desktop found: $stremioDir" -ForegroundColor Green
Write-Host "[OK] Node.js found:         $nodeExe" -ForegroundColor Green
if ($ffmpegCmd) {
    Write-Host "[OK] FFmpeg found:          $($ffmpegCmd.Source)" -ForegroundColor Green
} else {
    Write-Host "[i]  FFmpeg not found (optional - needed only for automatic subtitle sync)." -ForegroundColor DarkGray
}

$releaseUrl = 'https://github.com/MohammedAbunaser/stremio-enhanced/releases/latest/download/Stremio-Enhanced-Windows.zip'
$tempRoot = Join-Path $env:TEMP ('stremio-enhanced-install-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$zipFile = Join-Path $tempRoot 'Stremio-Enhanced-Windows.zip'
$extractDir = Join-Path $tempRoot 'extracted'

try {
    New-Item -ItemType Directory -Path $extractDir -Force | Out-Null
    Write-Host "[..] Downloading latest Stremio Enhanced release from GitHub..." -ForegroundColor Cyan
    Invoke-WebRequest -Uri $releaseUrl -OutFile $zipFile -UseBasicParsing

    Write-Host "[..] Extracting package..." -ForegroundColor Cyan
    Expand-Archive -Path $zipFile -DestinationPath $extractDir -Force

    # 3. Stop running Stremio_Enhanced instances and stale local UI/proxy servers if open
    Get-Process -Name "Stremio_Enhanced" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    try {
        Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -match 'serve-build\.mjs|stremio-enhanced-server\.cjs' } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    } catch {
        # Best effort cleanup of stale background node server
    }
    Start-Sleep -Milliseconds 500

    # Clear stale WebView2 Service Worker / HTTP caches so updated UI assets load immediately
    $wvDefault = Join-Path $stremioDir "stremio-shell-ng.exe.WebView2\EBWebView\Default"
    foreach ($cacheSub in @("Service Worker", "Cache", "Code Cache")) {
        $cachePath = Join-Path $wvDefault $cacheSub
        if (Test-Path -LiteralPath $cachePath) {
            Remove-Item -LiteralPath $cachePath -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    # 4. Copy app bundle to %LOCALAPPDATA%\Programs\Stremio_Enhanced
    Write-Host "[..] Installing Stremio Enhanced files..." -ForegroundColor Cyan
    New-Item -ItemType Directory -Path $installDir -Force | Out-Null
    robocopy (Join-Path $extractDir "app") $installDir /MIR /NFL /NDL /NJH /NJS /NC /NS | Out-Null
    if ($LASTEXITCODE -ge 8) {
        throw "Failed to copy app files (robocopy exit code $LASTEXITCODE)"
    }

    # 5. Copy Stremio_Enhanced.exe and write launch config
    $targetExe = Join-Path $stremioDir "Stremio_Enhanced.exe"
    Copy-Item (Join-Path $extractDir "Stremio_Enhanced.exe") $targetExe -Force

    $launchConfig = @{
        home = $installDir
        node = $nodeExe
    } | ConvertTo-Json
    $launchJsonPath = Join-Path $stremioDir "Stremio_Enhanced.launch.json"
    [System.IO.File]::WriteAllText($launchJsonPath, $launchConfig, [System.Text.UTF8Encoding]::new($false))

    # 6. Create shortcut in ASCII temp path first, then copy via Unicode-safe Copy-Item
    # (Avoids WScript.Shell.Save failing on non-ASCII / Arabic OneDrive Desktop paths)
    $iconPath = Join-Path $installDir "stremio_enhanced.ico"
    $tmpLnk = Join-Path $tempRoot "Stremio Enhanced.lnk"
    $wsh = New-Object -ComObject WScript.Shell
    $sc = $wsh.CreateShortcut($tmpLnk)
    $sc.TargetPath = $targetExe
    $sc.WorkingDirectory = $stremioDir
    $sc.Description = "Stremio Enhanced Edition"
    if (Test-Path $iconPath) {
        $sc.IconLocation = "$iconPath,0"
    }
    $sc.Save()

    $desktopDir = [Environment]::GetFolderPath('Desktop')
    if (!$desktopDir -or !(Test-Path -LiteralPath $desktopDir)) {
        $desktopDir = Join-Path $env:USERPROFILE "Desktop"
    }
    $programsDir = [Environment]::GetFolderPath('Programs')

    foreach ($dir in @($desktopDir, $programsDir)) {
        if ($dir -and (Test-Path -LiteralPath $dir)) {
            try {
                Copy-Item -LiteralPath $tmpLnk -Destination (Join-Path $dir "Stremio Enhanced.lnk") -Force
            } catch {
                Write-Host "[!] Could not create shortcut in $dir (continuing)" -ForegroundColor Yellow
            }
        }
    }

    Write-Host ""
    Write-Host "[OK] Stremio Enhanced installed successfully!" -ForegroundColor Green
    Write-Host "     Shortcuts created on Desktop and Start Menu." -ForegroundColor Gray
    Write-Host "     Launching Stremio Enhanced..." -ForegroundColor Cyan
    Write-Host ""

    Start-Process -FilePath $targetExe -WorkingDirectory $stremioDir
} finally {
    if (Test-Path $tempRoot) {
        Remove-Item $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}
