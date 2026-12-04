<#
  Gives disk space back to Windows after WSL / Docker Desktop have used it.

  Why this is needed: WSL and Docker Desktop keep their files inside virtual disk images (.vhdx).
  Those images grow when data is written but do not shrink when files are deleted, so C: stays
  full even after `docker system prune` or deleting files inside Ubuntu.

  Run it from an ADMINISTRATOR PowerShell. Copy it to a Windows folder first, because it shuts
  WSL down and the project lives inside WSL:
      Copy-Item \\wsl$\Ubuntu\home\ugo\projects\NUTS\scripts\windows\reclaim-disk-space.ps1 $env:TEMP\
      powershell -ExecutionPolicy Bypass -File $env:TEMP\reclaim-disk-space.ps1
  Add -SkipSparse to leave out step 2 (see below).

  What it does, in order:
    1. Quits Docker Desktop and shuts WSL down (everything running in them stops).
    2. Turns on a sparse disk for the Ubuntu distro, so it hands freed space back by itself from
       now on (needs WSL 2.0 or newer). Microsoft notes sparse disks carry a small risk of data
       corruption, so this step can be skipped with -SkipSparse.
    3. Compacts Docker Desktop's disk image, which is the largest file.
  It deletes no project files and no Docker images or volumes; it only shrinks the image files.

  Before running it, in Ubuntu, start Docker Desktop and free what Docker no longer needs:
      docker builder prune -f --keep-storage 6GB
      docker image prune -f
#>
param([switch]$SkipSparse)

$ErrorActionPreference = 'Stop'

$identity = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $identity.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run this from an Administrator PowerShell (right-click PowerShell, Run as administrator).'
}

function Show-Free { $d = Get-PSDrive C; '{0:N1} GB free on C:' -f ($d.Free / 1GB) }

Write-Host "Before: $(Show-Free)"

Write-Host 'Quitting Docker Desktop...'
Get-Process 'Docker Desktop', 'com.docker.backend', 'com.docker.proxy' -ErrorAction SilentlyContinue |
    Stop-Process -Force
Write-Host 'Shutting WSL down...'
wsl --shutdown
Start-Sleep -Seconds 8

$distro = 'Ubuntu'
if ($SkipSparse) {
    Write-Host 'Skipping the sparse-disk step.'
} else {
    Write-Host "Making the $distro disk sparse (it will shrink by itself from now on)..."
    wsl --manage $distro --set-sparse true
    wsl --shutdown
}

$dockerDisk = Join-Path $env:LOCALAPPDATA 'Docker\wsl\disk\docker_data.vhdx'
if (Test-Path $dockerDisk) {
    Write-Host ('Compacting Docker Desktop disk ({0:N1} GB)...' -f ((Get-Item $dockerDisk).Length / 1GB))
    $script = New-TemporaryFile
    @(
        "select vdisk file=`"$dockerDisk`""
        'attach vdisk readonly'
        'compact vdisk'
        'detach vdisk'
        'exit'
    ) | Set-Content -Path $script -Encoding ascii
    try { diskpart /s $script } finally { Remove-Item $script -Force }
    Write-Host ('Docker disk is now {0:N1} GB' -f ((Get-Item $dockerDisk).Length / 1GB))
} else {
    Write-Host "Docker disk not found at $dockerDisk (skipped)."
}

Write-Host "After:  $(Show-Free)"
Write-Host 'Done. Start Docker Desktop again, then `npm run dev`.'
