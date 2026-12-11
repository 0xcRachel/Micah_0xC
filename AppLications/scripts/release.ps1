<#
.SYNOPSIS
    Phat hanh Micah 0xC bang mot lenh: bump -> build -> bump lai (lay .sig) -> gh release.

.DESCRIPTION
    Bon thu hay hong khi lam tay, script nay lo het:

    1. rustc release-profile chet voi STATUS_STACK_BUFFER_OVERRUN (0xc0000409) khi
       LTO bat. RUST_MIN_STACK=64MB + CARGO_BUILD_JOBS=1 la cach duy nhat chay duoc
       trong repo nay, nen dat san.

    2. TAURI_SIGNING_PRIVATE_KEY nhan NOI DUNG file, khong phai duong dan. Script
       doc file .key roi moi dat bien, de khong ai phai copy 3000 ky tu vao shell.

    3. latest.json chi co chu ky khi bump SAU build - .sig chi sinh ra cung artifact.
       Script bump lan 1 (dat version), build, roi bump lan 2 tren cung version de
       updateLatestJson nhin thay .sig.

    4. gh release create can asset that. Script kiem tra file ton tai va co
       kich thuoc truoc khi goi, khong de release rong.

.PARAMETER Version
    Version moi, he x.y.z. Hoac patch / minor / major de tang.

.PARAMETER Notes
    Ghi chu release. Vao version-config.json + latest.json.

.PARAMETER Draft
    Tao release o che do draft (kiem tra truoc khi phat).

.EXAMPLE
    .\scripts\release.ps1 2.0.2 "sua toast hien day du blocker"

.EXAMPLE
    .\scripts\release.ps1 patch -Notes "hotfix cai DLL"

.NOTES
    Chay tu AppLications/. Can: node, npx tauri, gh da dang nhap.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string]$Version,

    [Parameter(Position = 1)]
    [string]$Notes = '',

    [switch]$Draft
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$Root = Split-Path -Parent $PSScriptRoot
$RepoRoot = Split-Path -Parent $Root
$BundleDir = Join-Path $Root 'src-tauri\target\release\bundle\nsis'
$KeyFile = Join-Path $env:USERPROFILE '.tauri\micah0xc.key'
$PassFile = Join-Path $env:USERPROFILE '.tauri\micah0xc.pass'
$TauriConf = Join-Path $Root 'src-tauri\tauri.conf.json'

function Step([string]$Text) {
    Write-Host ''
    Write-Host "== $Text" -ForegroundColor Cyan
}

function Fail([string]$Text) {
    Write-Host "!! $Text" -ForegroundColor Red
    exit 1
}

# gh ghi tien do va loi thuong (release not found, dang upload...) ra stderr.
# Voi $ErrorActionPreference='Stop', PowerShell bien moi dong stderr cua lenh
# native thanh loi terminating — script chet giua luc phat hanh du build da xong.
# Moi lenh gh chay trong khoi Continue, con lai van Stop.
function Gh {
    param(
        [switch]$Quiet,
        [Parameter(ValueFromRemainingArguments = $true)] $GhArgs
    )
    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        if ($Quiet) {
            & gh @GhArgs 2>&1 | Out-Null
        }
        else {
            & gh @GhArgs 2>&1 | ForEach-Object { Write-Host "    $_" }
        }
    }
    finally {
        $script:GhExit = $LASTEXITCODE
        $ErrorActionPreference = $prev
    }
}

# --- 0. Kiem tra moi thu truoc khi build 15 phut ---------------------------------
Step 'Kiem tra cong cu'

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail 'Khong thay node.' }
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { Fail 'Khong thay gh (GitHub CLI).' }
if (-not (Test-Path $TauriConf)) { Fail "Khong thay $TauriConf" }
if (-not (Test-Path $KeyFile)) { Fail "Khong thay khoa ky: $KeyFile" }
if (-not (Test-Path $PassFile)) { Fail "Khong thay mat khau khoa: $PassFile" }

Gh -Quiet auth status
if ($script:GhExit -ne 0) { Fail 'gh chua dang nhap. Chay: gh auth login' }

# pubkey trong tauri.conf.json phai khop khoa dang dung, neu khong updater
# tu choi artifact ngay tren may nguoi dung chu khong bao loi o day.
$Conf = Get-Content $TauriConf -Raw | ConvertFrom-Json
$PubKeyInConf = ''
try { $PubKeyInConf = [string]$Conf.plugins.updater.pubkey } catch { $PubKeyInConf = '' }
if (-not $PubKeyInConf) { Fail 'tauri.conf.json thieu plugins.updater.pubkey - updater khong xac thuc duoc.' }
$PubKeyFile = "$KeyFile.pub"
if (Test-Path $PubKeyFile) {
    $PubKeyOnDisk = (Get-Content $PubKeyFile -Raw).Trim()
    if ($PubKeyInConf.Trim() -ne $PubKeyOnDisk) {
        Fail 'pubkey trong tauri.conf.json KHONG khop voi .key.pub. Updater se tu choi ban moi.'
    }
    Write-Host '  pubkey khop .key.pub'
} else {
    Write-Host "  (!) khong thay $PubKeyFile - bo qua doi chieu pubkey" -ForegroundColor Yellow
}

# --- 1. Moi truong build ---------------------------------------------------------
Step 'Dat bien moi truong build'

# LTO + release profile lam rustc chet stack tren may nay; day la nguong da chung minh.
$env:RUST_MIN_STACK = '67108864'
$env:CARGO_BUILD_JOBS = '1'
$env:TAURI_SIGNING_PRIVATE_KEY = (Get-Content $KeyFile -Raw).Trim()
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = (Get-Content $PassFile -Raw).Trim()
$KeyLen = $env:TAURI_SIGNING_PRIVATE_KEY.Length
Write-Host '  RUST_MIN_STACK=67108864  CARGO_BUILD_JOBS=1'
Write-Host ("  khoa ky: {0} ({1} ky tu)" -f $KeyFile, $KeyLen)

# --- 2. Bump lan 1: dat version de build sinh artifact dung ten ------------------
Step "Bump version -> $Version"

Push-Location $Root
try {
    $bumpArgs = @('scripts/bump-version.js', $Version)
    if ($Notes) { $bumpArgs += @('--notes', $Notes) }
    node @bumpArgs
    if ($LASTEXITCODE -ne 0) { Fail 'bump-version.js loi.' }

    $Resolved = [regex]::Match((Get-Content (Join-Path $Root 'src-tauri\Cargo.toml') -Raw), '^version\s*=\s*"([^"]+)"', 'Multiline').Groups[1].Value
    if (-not $Resolved) { Fail 'Khong doc duoc version tu Cargo.toml sau khi bump.' }
    Write-Host "  version thuc te: $Resolved"

    # --- 3. Build ---------------------------------------------------------------
    Step "tauri build ($Resolved)"
    npx tauri build
    if ($LASTEXITCODE -ne 0) { Fail 'tauri build that bai.' }

    # --- 4. Xac nhan artifact + chu ky -----------------------------------------
    Step 'Kiem tra artifact'

    if (-not (Test-Path $BundleDir)) { Fail "Khong thay thu muc bundle: $BundleDir" }

    $Exe = Get-ChildItem $BundleDir -Filter "*-setup.exe" |
        Where-Object { $_.Name -like "*$Resolved*" } |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1
    if (-not $Exe) { Fail "Khong thay *$Resolved*-setup.exe trong $BundleDir" }

    $Msi = Get-ChildItem (Join-Path $Root 'src-tauri\target\release\bundle\msi') -Filter '*.msi' -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -like "*$Resolved*" } |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1

    $SigPath = "$($Exe.FullName).sig"
    if (-not (Test-Path $SigPath)) { Fail "Khong thay chu ky: $SigPath - build khong ky duoc." }
    $Sig = (Get-Content $SigPath -Raw).Trim()
    if ($Sig.Length -lt 100) { Fail "Chu ky qua ngan ($($Sig.Length) ky tu) - sai khoa?" }

    Write-Host ("  exe : {0} ({1:N0} B)" -f $Exe.Name, $Exe.Length)
    if ($Msi) { Write-Host ("  msi : {0} ({1:N0} B)" -f $Msi.Name, $Msi.Length) }
    Write-Host ("  sig : {0} ky tu" -f $Sig.Length)

    # --- 5. Bump lan 2: nap .sig vao latest.json --------------------------------
    Step 'Bump lan 2 (nap chu ky vao latest.json)'

    $bumpArgs2 = @('scripts/bump-version.js', $Resolved)
    if ($Notes) { $bumpArgs2 += @('--notes', $Notes) }
    node @bumpArgs2
    if ($LASTEXITCODE -ne 0) { Fail 'bump-version.js (lan 2) loi.' }

    $LatestJson = Join-Path $RepoRoot 'latest.json'
    $Latest = Get-Content $LatestJson -Raw | ConvertFrom-Json
    if ($Latest.version -ne $Resolved) { Fail "latest.json version $($Latest.version) != $Resolved" }
    $SigInFeed = $Latest.platforms.'windows-x86_64'.signature
    if (-not $SigInFeed) { Fail 'latest.json chua co signature - updater se tu choi.' }
    if ($SigInFeed -ne $Sig) { Fail 'signature trong latest.json khac .sig cua artifact.' }
    Write-Host '  latest.json da ky, khop artifact'

    # --- 6. Phat hanh ----------------------------------------------------------
    Step "gh release create v$Resolved"

    $Tag = "v$Resolved"
    $Assets = @($Exe.FullName)
    if ($Msi) { $Assets += $Msi.FullName }
    $Assets += $LatestJson

    Gh -Quiet release view $Tag
    if ($script:GhExit -eq 0) {
        Write-Host "  release $Tag da ton tai - upload de len asset cu" -ForegroundColor Yellow
        Gh release upload $Tag @Assets --clobber
        if ($script:GhExit -ne 0) { Fail 'gh release upload that bai.' }
        Gh release edit $Tag --title "Micah 0xC $Resolved" --latest
        if ($script:GhExit -ne 0) { Fail 'gh release edit that bai.' }
    } else {
        $relArgs = @('release', 'create', $Tag) + $Assets +
            @('--title', "Micah 0xC $Resolved", '--latest')
        if ($Notes) { $relArgs += @('--notes', $Notes) } else { $relArgs += @('--notes', "Micah 0xC $Resolved") }
        if ($Draft) { $relArgs += '--draft' }
        Gh @relArgs
        if ($script:GhExit -ne 0) { Fail 'gh release create that bai.' }
    }

    # --- 7. Xac nhan that: luong tai that tu feed ------------------------------
    Step 'Do lai feed phat hanh'

    $Feed = Invoke-RestMethod -Uri 'https://github.com/0xcRachel/Micah_0xC/releases/latest/download/latest.json' -TimeoutSec 30
    if ($Feed.version -ne $Resolved) {
        Write-Host "  (!) feed dang tra version $($Feed.version), vua phat $Resolved - CDN tre, thu lai sau" -ForegroundColor Yellow
    } else {
        Write-Host "  feed OK: version $($Feed.version), sig $($Feed.platforms.'windows-x86_64'.signature.Length) ky tu"
    }

    Write-Host ''
    Write-Host "Xong: $Tag" -ForegroundColor Green
    Write-Host "  https://github.com/0xcRachel/Micah_0xC/releases/tag/$Tag"
}
finally {
    Pop-Location
    Remove-Item Env:\TAURI_SIGNING_PRIVATE_KEY -ErrorAction SilentlyContinue
    Remove-Item Env:\TAURI_SIGNING_PRIVATE_KEY_PASSWORD -ErrorAction SilentlyContinue
}
