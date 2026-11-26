# DevBunker Desktop (Windows NSIS Setup.exe) One-Step Build Script
$ErrorActionPreference = "Stop"

$repoRoot = $PSScriptRoot
$env:PATH = "C:\Users\Катя\AppData\Local\Programs\go\bin;C:\Users\Катя\AppData\Local\Programs\nodejs;C:\Users\Катя\AppData\Local\Programs\Python\Python312;$env:PATH"

Write-Host "[1/6] Building embedded React/TypeScript web UI..."
Push-Location -LiteralPath "$repoRoot\web"
& npm.cmd install --no-audit --no-fund
& npm.cmd run build
Pop-Location

Write-Host "[2/6] Running Go tests & compiling bundled devbunker-server.exe..."
Push-Location -LiteralPath $repoRoot
New-Item -ItemType Directory -Force -Path "$repoRoot\bin", "$repoRoot\dist" | Out-Null
$env:CGO_ENABLED = "0"
go test ./...
go build -trimpath -ldflags="-s -w" -o "$repoRoot\bin\devbunker-server.exe" .\cmd\devbunker
Pop-Location

Write-Host "[3/6] Generating tactical desktop & tray icons..."
python "$repoRoot\desktop\scripts\gen-icons.py"

Write-Host "[4/6] Installing Electron & electron-builder dependencies..."
Push-Location -LiteralPath "$repoRoot\desktop"
& npm.cmd install --no-audit --no-fund
$electronExe = "$repoRoot\desktop\node_modules\electron\dist\electron.exe"
if (-not (Test-Path -LiteralPath $electronExe)) {
    Write-Host "      Unpacking Electron binary via @electron/get + tar.exe..."
    $zipPath = (node -e "const { downloadArtifact } = require('@electron/get'); const pkg = require('./node_modules/electron/package.json'); downloadArtifact({ version: pkg.version, artifactName: 'electron', platform: 'win32', arch: 'x64' }).then(p => console.log(p));").Trim()
    if (-not $zipPath -or -not (Test-Path -LiteralPath $zipPath)) {
        throw "Could not resolve Electron zip archive"
    }
    $distDir = "$repoRoot\desktop\node_modules\electron\dist"
    New-Item -ItemType Directory -Force -Path $distDir | Out-Null
    tar.exe -xf $zipPath -C $distDir
    if (Test-Path -LiteralPath "$distDir\electron.d.ts") {
        Move-Item -LiteralPath "$distDir\electron.d.ts" -Destination "$repoRoot\desktop\node_modules\electron\electron.d.ts" -Force
    }
    [System.IO.File]::WriteAllText("$repoRoot\desktop\node_modules\electron\path.txt", "electron.exe")
    if (-not (Test-Path -LiteralPath $electronExe)) {
        throw "Failed to extract electron.exe into $distDir"
    }
}
Pop-Location

Write-Host "[5/6] Preparing ASCII staging directories for NSIS..."
$ebCache = "C:\Users\Public\devbunker-eb-cache"
$stageRoot = "C:\Users\Public\devbunker-stage"
$stageDist = "C:\Users\Public\devbunker-dist"
$stageTmp = "C:\Users\Public\devbunker-tmp"
New-Item -ItemType Directory -Force -Path $ebCache, $stageTmp | Out-Null

foreach ($d in @($stageRoot, $stageDist)) {
    if (Test-Path -LiteralPath $d) {
        cmd /c rmdir /s /q "`"$d`""
    }
}

New-Item -ItemType Directory -Force -Path "$stageRoot\bin", "$stageRoot\desktop\assets", $stageDist | Out-Null
Copy-Item -LiteralPath "$repoRoot\bin\devbunker-server.exe" -Destination "$stageRoot\bin\devbunker-server.exe" -Force
foreach ($f in @("main.cjs", "preload.cjs", "offline.html", "package.json")) {
    Copy-Item -LiteralPath "$repoRoot\desktop\$f" -Destination "$stageRoot\desktop\$f" -Force
}
if (Test-Path -LiteralPath "$repoRoot\desktop\package-lock.json") {
    Copy-Item -LiteralPath "$repoRoot\desktop\package-lock.json" -Destination "$stageRoot\desktop\package-lock.json" -Force
}
Copy-Item -Path "$repoRoot\desktop\assets\*" -Destination "$stageRoot\desktop\assets" -Recurse -Force
cmd /c mklink /J "`"$stageRoot\desktop\node_modules`"" "`"$repoRoot\desktop\node_modules`"" | Out-Null

Write-Host "[6/6] Packaging Windows NSIS installer (DevBunker-Setup-0.5.0.exe)..."
$oldTemp = $env:TEMP
$oldTmp = $env:TMP
try {
    $env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
    $env:ELECTRON_BUILDER_CACHE = $ebCache
    $env:TEMP = $stageTmp
    $env:TMP = $stageTmp

    Push-Location -LiteralPath "$stageRoot\desktop"
    & "$stageRoot\desktop\node_modules\.bin\electron-builder.cmd" --win nsis --x64 `
        "--config.electronDist=$stageRoot\desktop\node_modules\electron\dist" `
        "--config.directories.output=$stageDist"
    if ($LASTEXITCODE -ne 0) {
        throw "electron-builder failed with exit code $LASTEXITCODE"
    }
    Pop-Location

    $setupExe = Get-ChildItem -LiteralPath $stageDist -Filter "*.exe" | Where-Object { $_.Name -like "*Setup*" } | Select-Object -First 1
    if (-not $setupExe) {
        throw "NSIS installer was not created in $stageDist"
    }
    $finalInstaller = "$repoRoot\dist\DevBunker-Setup-0.5.0.exe"
    foreach ($oldVer in @("0.3.0", "0.4.0")) {
        $oldInstaller = "$repoRoot\dist\DevBunker-Setup-$oldVer.exe"
        if (Test-Path -LiteralPath $oldInstaller) {
            Remove-Item -LiteralPath $oldInstaller -Force -ErrorAction SilentlyContinue
        }
    }
    Copy-Item -LiteralPath $setupExe.FullName -Destination $finalInstaller -Force

    if (Test-Path -LiteralPath "$stageDist\win-unpacked") {
        $unpackedDst = "$repoRoot\dist\win-unpacked"
        if (Test-Path -LiteralPath $unpackedDst) {
            Remove-Item -LiteralPath $unpackedDst -Recurse -Force
        }
        Copy-Item -LiteralPath "$stageDist\win-unpacked" -Destination $unpackedDst -Recurse -Force
    }

    $sizeMB = [math]::Round((Get-Item -LiteralPath $finalInstaller).Length / 1MB, 2)
    Write-Host "[OK] Desktop Installer ready: $finalInstaller ($sizeMB MB)"
}
finally {
    $env:TEMP = $oldTemp
    $env:TMP = $oldTmp
    if ((Get-Location).Path -like "$stageRoot*") {
        Set-Location -LiteralPath $repoRoot
    }
    foreach ($d in @($stageRoot, $stageDist, $stageTmp)) {
        if (Test-Path -LiteralPath $d) {
            cmd /c rmdir /s /q "`"$d`""
        }
    }
}
