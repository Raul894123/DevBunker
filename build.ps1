# DevBunker One-Step Build Script for Windows (PowerShell)
$ErrorActionPreference = "Stop"

Write-Host "[1/3] Building embedded React/TypeScript web client..."
Push-Location "$PSScriptRoot\web"
& npm.cmd install --no-audit --no-fund
& npm.cmd run build
Pop-Location

Write-Host "[2/3] Running Go unit and integration tests..."
Push-Location $PSScriptRoot
$env:CGO_ENABLED = "0"
go test ./...

Write-Host "[3/3] Compiling single static executable devbunker.exe..."
go build -trimpath -ldflags="-s -w" -o devbunker.exe .\cmd\devbunker
Pop-Location

Write-Host "[OK] Build complete! Run: .\devbunker.exe init && .\devbunker.exe serve"
