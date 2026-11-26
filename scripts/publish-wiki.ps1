# Publishes all Markdown pages from ./wiki/*.md to GitHub Wiki (DevBunker.wiki.git)
$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$wikiSrc = Join-Path $repoRoot "wiki"
$wikiUrl = "https://github.com/Raul894123/DevBunker.wiki.git"
$tmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("devbunker-wiki-" + [guid]::NewGuid().ToString("N"))

if (-not (Test-Path -LiteralPath $wikiSrc)) {
    throw "Wiki source folder missing: $wikiSrc"
}

Write-Host "[1/4] Checking GitHub Wiki repository availability..."
$env:GCM_INTERACTIVE = "never"
$env:GIT_TERMINAL_PROMPT = "0"
$null = git ls-remote $wikiUrl 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Host ""
    Write-Host "[!] GitHub Wiki git repo does not exist yet ($wikiUrl)." -ForegroundColor Yellow
    Write-Host "    GitHub creates DevBunker.wiki.git only after saving the very first page in browser:"
    Write-Host "    1. Open: https://github.com/Raul894123/DevBunker/wiki/_new"
    Write-Host "    2. Click the green 'Save Page' button once (even with placeholder text)."
    Write-Host "    3. Re-run: .\scripts\publish-wiki.ps1"
    Write-Host ""
    exit 1
}

try {
    Write-Host "[2/4] Cloning $wikiUrl..."
    git clone $wikiUrl $tmpDir
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to clone $wikiUrl"
    }

    Write-Host "[3/4] Copying Wiki pages (Home, _Sidebar, _Footer & guides)..."
    Copy-Item -Path (Join-Path $wikiSrc "*.md") -Destination $tmpDir -Force

    Push-Location -LiteralPath $tmpDir
    git add *.md
    $status = git status --porcelain
    if (-not $status) {
        Write-Host "[OK] GitHub Wiki is already up to date!"
        Pop-Location
        exit 0
    }

    Write-Host "[4/4] Committing and pushing Wiki pages to GitHub..."
    git commit -m "docs(wiki): publish DevBunker Wiki pages"
    if ($LASTEXITCODE -ne 0) {
        throw "git commit failed"
    }
    git push origin HEAD
    if ($LASTEXITCODE -ne 0) {
        throw "git push failed"
    }
    Pop-Location

    Write-Host "[OK] Published all Wiki pages! Live at: https://github.com/Raul894123/DevBunker/wiki" -ForegroundColor Green
}
finally {
    if (Test-Path -LiteralPath $tmpDir) {
        Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
