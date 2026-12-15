<#
.SYNOPSIS
Installs seavxrouter from GitHub Releases on Windows.

.DESCRIPTION
Downloads the prebuilt seavxrouter.exe for this machine, verifies it against
the release checksums.txt, installs it into a per-user directory, and adds that
directory to the user PATH. No administrator rights are required.

.PARAMETER Version
Release tag to install (default: latest). Accepts v0.1.1 or 0.1.1.

.PARAMETER Dir
Install directory. Defaults to $env:LOCALAPPDATA\Programs\SeavxRouter.

.PARAMETER NoPath
Skip adding the install directory to the user PATH.

.PARAMETER Force
Stop a running seavxrouter process before replacing the binary.

.PARAMETER Help
Show this help.

.EXAMPLE
irm https://raw.githubusercontent.com/seaavey/SeavxRouter/main/install.ps1 | iex

.EXAMPLE
.\install.ps1 -Version v0.1.1 -Dir "$HOME\bin"
#>
[CmdletBinding()]
param(
    [string]$Version = $(if ($env:SEAVX_VERSION) { $env:SEAVX_VERSION } else { 'latest' }),
    [Alias('InstallDir')]
    [string]$Dir = $env:SEAVX_INSTALL_DIR,
    [switch]$NoPath,
    [switch]$Force,
    [switch]$Help
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Repo = 'seaavey/SeavxRouter'
$Bin = 'seavxrouter'

function Fail([string]$Message) {
    throw "install.ps1: $Message"
}

function Show-Usage {
    @'
Install seavxrouter from GitHub Releases.

Usage: .\install.ps1 [-Version TAG] [-Dir DIR] [-NoPath] [-Force]

Options:
  -Version TAG   release tag to install (default: latest)
  -Dir DIR       install directory
                 (default: %LOCALAPPDATA%\Programs\SeavxRouter)
  -NoPath        do not add the install directory to the user PATH
  -Force         stop a running seavxrouter before replacing the binary
  -Help          show this help

Environment:
  SEAVX_VERSION       same as -Version
  SEAVX_INSTALL_DIR   same as -Dir

Examples:
  irm https://raw.githubusercontent.com/seaavey/SeavxRouter/main/install.ps1 | iex
  .\install.ps1 -Version v0.1.1 -Dir "$HOME\bin"
'@
}

if ($Help) {
    Show-Usage
    return
}

if (-not $Version -or $Version -eq 'latest') {
    $Version = 'latest'
} elseif (-not $Version.StartsWith('v')) {
    $Version = "v$Version"
}

$archRaw = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
switch ($archRaw.ToUpperInvariant()) {
    'AMD64' { $arch = 'amd64' }
    'ARM64' { $arch = 'arm64' }
    'X86' { $arch = '386' }
    default { Fail "unsupported architecture: $archRaw" }
}

$asset = "$Bin-windows-$arch.zip"

if (-not $Dir) {
    if (-not $env:LOCALAPPDATA) {
        Fail 'LOCALAPPDATA is not set; pass -Dir explicitly'
    }
    $Dir = Join-Path $env:LOCALAPPDATA 'Programs\SeavxRouter'
}
$Dir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Dir)

if ($Version -eq 'latest') {
    $base = "https://github.com/$Repo/releases/latest/download"
} else {
    $base = "https://github.com/$Repo/releases/download/$Version"
}

# Windows PowerShell 5.1 can default to TLS 1.0 on older builds.
if ($PSVersionTable.PSVersion.Major -lt 6) {
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    } catch {
        # TLS 1.2 unavailable; Invoke-WebRequest will report the real failure.
    }
}

function Get-ReleaseAsset([string]$Url, [string]$OutFile) {
    $params = @{ Uri = $Url; OutFile = $OutFile }
    if ($PSVersionTable.PSVersion.Major -lt 6) {
        $params['UseBasicParsing'] = $true
    }
    for ($attempt = 1; $attempt -le 3; $attempt++) {
        try {
            Invoke-WebRequest @params
            return
        } catch {
            if ($attempt -eq 3) {
                Fail "download failed: $Url`n$($_.Exception.Message)"
            }
            Start-Sleep -Seconds 1
        }
    }
}

$tmp = Join-Path ([IO.Path]::GetTempPath()) ("seavxrouter-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp -Force | Out-Null

try {
    $download = Join-Path $tmp $asset
    $checksums = Join-Path $tmp 'checksums.txt'

    Write-Host "downloading $asset ($Version)"
    Get-ReleaseAsset "$base/$asset" $download
    Get-ReleaseAsset "$base/checksums.txt" $checksums

    $expected = $null
    foreach ($line in Get-Content -LiteralPath $checksums) {
        $parts = $line.Trim() -split '\s+'
        if ($parts.Count -ge 2 -and $parts[1] -eq $asset) {
            $expected = $parts[0].ToLowerInvariant()
            break
        }
    }
    if (-not $expected) {
        Fail "no checksum for $asset in checksums.txt"
    }

    $actual = (Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne $expected) {
        Fail "checksum mismatch for $asset"
    }

    if (-not (Test-Path -LiteralPath $Dir)) {
        New-Item -ItemType Directory -Path $Dir -Force | Out-Null
    }

    $extract = Join-Path $tmp 'extract'
    Expand-Archive -LiteralPath $download -DestinationPath $extract -Force
    $exe = Join-Path $extract "$Bin.exe"
    if (-not (Test-Path -LiteralPath $exe)) {
        Fail "$asset did not contain $Bin.exe"
    }

    $target = Join-Path $Dir "$Bin.exe"
    $running = @(Get-Process -Name $Bin -ErrorAction SilentlyContinue)
    if ($running.Count -gt 0) {
        if (-not $Force) {
            $pids = ($running | ForEach-Object { $_.Id }) -join ', '
            Fail "$Bin is running (PID $pids); close it or rerun with -Force"
        }
        $running | Stop-Process -Force
        Start-Sleep -Milliseconds 500
    }

    Copy-Item -LiteralPath $exe -Destination $target -Force
    if ($env:OS -eq 'Windows_NT') {
        Unblock-File -LiteralPath $target -ErrorAction SilentlyContinue
    }

    Write-Host "installed $target"
} finally {
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}

if (-not $NoPath) {
    $normalizedDir = $Dir.TrimEnd('\')
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $entries = @()
    if ($userPath) {
        $entries = @($userPath -split ';' | Where-Object { $_ } | ForEach-Object { $_.TrimEnd('\') })
    }
    if ($entries -notcontains $normalizedDir) {
        try {
            $newPath = if ($userPath) { "$userPath;$Dir" } else { $Dir }
            [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
            Write-Host "added $Dir to the user PATH"
        } catch {
            Write-Warning "could not update the user PATH: $($_.Exception.Message)"
            Write-Warning "add $Dir to PATH manually"
        }
    }
}

Write-Host ''
Write-Host 'next (open a new terminal if seavxrouter is not found):'
Write-Host "  $Bin"
Write-Host '  open http://127.0.0.1:20128/admin/ and create the admin password'
Write-Host '  (first-run setup is loopback-only; the router starts even with'
Write-Host '  no provider account configured yet)'
