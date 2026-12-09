<#
.SYNOPSIS
  Rebuilds and restarts the Transtrack stack on this machine (the Docker
  stack published through the Cloudflare tunnel), with a database backup
  first.

.DESCRIPTION
  Always uses the same compose project name and env file as the running
  stack, so a deploy can never start a second database or hand the API the
  wrong passwords:

    docker compose -p transtrack --env-file .env.production
      -f docker-compose.yml -f docker-compose.cloudflare.yml up -d --build --wait

  Steps:
    1. Checks Docker, the env file and the compose configuration.
    2. Backs up the database (pg_dump custom format) to ..\db-backups and
       checks the backup can be read. Keeps the newest -KeepBackups files.
    3. Rebuilds the images and restarts the containers. The API applies
       pending Prisma migrations when it starts.
    4. Checks the API health endpoint and lists the latest migrations.

  Secrets in the env file are never printed.

.EXAMPLE
  .\deploy\deploy.ps1
  Back up, rebuild everything, restart.

.EXAMPLE
  .\deploy\deploy.ps1 -Services api,web
  Rebuild and restart only the API and the web front end.

.EXAMPLE
  .\deploy\deploy.ps1 -CheckOnly
  Validate the setup and show what would run, without changing anything.

.EXAMPLE
  .\deploy\deploy.ps1 -SkipBackup
  Skip the backup (only when one was just taken).
#>
[CmdletBinding()]
param(
  # Compose services to rebuild; empty means all of them.
  [string[]]$Services = @(),
  [switch]$SkipBackup,
  [switch]$CheckOnly,
  # Number of backups to keep in the backup folder.
  [int]$KeepBackups = 10,
  [string]$EnvFile = '.env.production',
  [string]$Project = 'transtrack'
)

# 'Continue', not 'Stop': Windows PowerShell 5.1 turns Docker's progress
# output on stderr into errors under 'Stop'. Every docker call's exit code
# is checked instead.
$ErrorActionPreference = 'Continue'
$repo = Split-Path -Parent $PSScriptRoot
$backupDir = Join-Path (Split-Path -Parent $repo) 'db-backups'
$composeArgs = @('compose', '-p', $Project, '--env-file', $EnvFile, '-f', 'docker-compose.yml', '-f', 'docker-compose.cloudflare.yml')

# A plain (non-secret) setting from the env file, or a default.
function Get-EnvSetting([string]$key, [string]$default) {
  $line = Get-Content $EnvFile | Where-Object { $_ -match "^\s*$key\s*=" } | Select-Object -First 1
  if (-not $line) { return $default }
  $value = ($line -split '=', 2)[1].Trim().Trim('"').Trim("'")
  if ($value) { return $value } else { return $default }
}

function Write-Step([string]$text) { Write-Host "`n==> $text" -ForegroundColor Cyan }
function Stop-Deploy([string]$text) { Write-Host "`nDEPLOY STOPPED: $text" -ForegroundColor Red; exit 1 }

# Runs docker with the given arguments and stops the deploy if it fails.
function Invoke-Docker([string[]]$arguments, [string]$failure) {
  & docker @arguments
  if ($LASTEXITCODE -ne 0) { Stop-Deploy $failure }
}

Push-Location $repo
try {
  # ── 1. Checks ─────────────────────────────────────────────────────────
  Write-Step 'Checking the setup'
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { Stop-Deploy 'Docker is not installed or not on PATH.' }
  & docker info --format '{{.ServerVersion}}' *> $null
  if ($LASTEXITCODE -ne 0) { Stop-Deploy 'Docker is not running. Start Docker Desktop and try again.' }
  if (-not (Test-Path $EnvFile)) { Stop-Deploy "$EnvFile not found in $repo." }
  $dbUser = Get-EnvSetting 'POSTGRES_USER' 'postgres'
  $dbName = Get-EnvSetting 'POSTGRES_DB' 'shuttle_db'

  & docker @composeArgs config --quiet
  if ($LASTEXITCODE -ne 0) { Stop-Deploy "The compose configuration is invalid with $EnvFile (see above)." }

  # A container from another compose project already holding the database
  # name means this would clash with it (what happened with project "repo").
  $dbProject = $null
  $labels = (& docker inspect shuttle_postgres --format '{{json .Config.Labels}}' 2>$null)
  if ($LASTEXITCODE -eq 0 -and $labels) { $dbProject = ($labels | ConvertFrom-Json).'com.docker.compose.project' }
  if ($dbProject -and $dbProject -ne $Project) {
    Stop-Deploy "The database container belongs to compose project '$dbProject', not '$Project'. Pass -Project $dbProject."
  }

  $commit = (& git rev-parse --short HEAD 2>$null)
  $branch = (& git rev-parse --abbrev-ref HEAD 2>$null)
  $dirty = (& git status --porcelain --untracked-files=no 2>$null)
  Write-Host "Code: $branch @ $commit"
  if ($dirty) { Write-Host 'Note: there are uncommitted changes; they will be deployed too.' -ForegroundColor Yellow }
  $target = if ($Services.Count) { $Services -join ', ' } else { 'all services' }
  Write-Host "Project: $Project   Env file: $EnvFile   Rebuild: $target"

  if ($CheckOnly) {
    Write-Host "`nChecks passed. Would run: docker $($composeArgs -join ' ') up -d --build --wait $($Services -join ' ')" -ForegroundColor Green
    exit 0
  }

  # ── 2. Backup ─────────────────────────────────────────────────────────
  if ($SkipBackup) {
    Write-Step 'Skipping the database backup (-SkipBackup)'
  } else {
    $running = (& docker @composeArgs ps --status running --services 2>$null) -contains 'postgres'
    if (-not $running) {
      Write-Step 'Database is not running; nothing to back up'
    } else {
      Write-Step 'Backing up the database'
      New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
      $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
      $name = "transtrack-$stamp-$commit.dump"
      $inContainer = "/tmp/$name"
      # Written inside the container and copied out, so PowerShell never
      # re-encodes the binary dump.
      Invoke-Docker ($composeArgs + @('exec', '-T', 'postgres', 'pg_dump', '-U', $dbUser, '-d', $dbName, '-Fc', '-f', $inContainer)) 'pg_dump failed.'
      & docker @composeArgs exec -T postgres pg_restore --list $inContainer | Out-Null
      if ($LASTEXITCODE -ne 0) { Stop-Deploy 'The backup could not be read back; not deploying.' }
      $dest = Join-Path $backupDir $name
      Invoke-Docker ($composeArgs + @('cp', "postgres:$inContainer", $dest)) 'Could not copy the backup out of the container.'
      & docker @composeArgs exec -T postgres rm -f $inContainer | Out-Null
      $size = (Get-Item $dest).Length
      if ($size -le 0) { Stop-Deploy "The backup at $dest is empty." }
      Write-Host ("Saved {0} ({1:N0} KB)" -f $dest, ($size / 1KB))

      $old = Get-ChildItem $backupDir -Filter 'transtrack-*.dump' | Sort-Object LastWriteTime -Descending | Select-Object -Skip $KeepBackups
      foreach ($file in $old) { Remove-Item $file.FullName; Write-Host "Removed old backup $($file.Name)" }
    }
  }

  # ── 3. Rebuild and restart ────────────────────────────────────────────
  Write-Step 'Rebuilding and restarting (the API applies migrations on start)'
  & docker @composeArgs up -d --build --wait @Services
  if ($LASTEXITCODE -ne 0) {
    Write-Host "`nRecent API log:" -ForegroundColor Yellow
    & docker @composeArgs logs --tail 30 api
    Stop-Deploy 'Containers did not become healthy (API log above). The backup from this run can restore the data if needed.'
  }

  # ── 4. Verify ─────────────────────────────────────────────────────────
  Write-Step 'Verifying'
  try {
    $health = Invoke-WebRequest -UseBasicParsing -TimeoutSec 15 -Uri 'http://127.0.0.1:5000/api/health'
    Write-Host "API health: $($health.StatusCode)"
  } catch {
    Stop-Deploy "API health check failed: $($_.Exception.Message)"
  }
  Write-Host 'Latest migrations:'
  $rows = & docker @composeArgs exec -T postgres psql -U $dbUser -d $dbName -tA -F '|' -c 'SELECT migration_name, finished_at IS NOT NULL FROM _prisma_migrations ORDER BY started_at DESC LIMIT 3'
  foreach ($row in $rows) {
    $name, $ok = $row -split '\|'
    if ($name) { Write-Host ("  {0}{1}" -f $name, $(if ($ok -eq 't') { '' } else { '  (FAILED)' })) }
  }
  & docker @composeArgs ps --format 'table {{.Service}}\t{{.Status}}'

  Write-Host "`nDeployed $branch @ $commit." -ForegroundColor Green
} finally {
  Pop-Location
}
