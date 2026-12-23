<#
.SYNOPSIS
  pg_restore a custom-format dump into a TARGET database (created if missing).

.DESCRIPTION
  Refuses to touch the live database (the database named in DATABASE_URL) unless -Force is given.
  Also refuses to restore into an existing non-empty database unless -Force is given.
  Server and credentials are taken from DATABASE_URL (or -DatabaseUrl); only the database name differs.

.EXAMPLE
  .\ops\restore-db.ps1 -DumpFile backups\aarogya_drishti-20261031-110519.dump -TargetDb aarogya_drishti_copy
  .\ops\restore-db.ps1 -DumpFile latest -TargetDb aarogya_drishti_copy
  .\ops\restore-db.ps1 -DumpFile backups\x.dump -TargetDb aarogya_drishti -Force   # overwrite LIVE: approval required
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$DumpFile,
    [Parameter(Mandatory)][string]$TargetDb,
    [string]$DatabaseUrl,
    [string]$PgBin,
    [switch]$Force
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\PgCommon.ps1')

Test-ValidDbName $TargetDb
$conn = ConvertFrom-DatabaseUrl (Resolve-DatabaseUrl $DatabaseUrl)
$bin = Find-PgBin $PgBin
$psql = Get-PgTool $bin 'psql'
$pgRestore = Get-PgTool $bin 'pg_restore'
$createdb = Get-PgTool $bin 'createdb'

if ($DumpFile -eq 'latest') {
    $latest = Get-ChildItem -LiteralPath (Join-Path (Get-RepoRoot) 'backups') -Filter '*.dump' -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $latest) { throw 'No .dump files found in backups\' }
    $DumpFile = $latest.FullName
}
if (-not (Test-Path -LiteralPath $DumpFile)) { throw "Dump file not found: $DumpFile" }
$DumpFile = (Resolve-Path -LiteralPath $DumpFile).Path

$isLive = ($TargetDb -ieq $conn.Database)
if ($isLive -and -not $Force) {
    throw "REFUSED: '$TargetDb' is the live database named in DATABASE_URL. Restore into another name, or re-run with -Force after written approval (stop the backend first)."
}

# Validate the archive before touching anything.
Invoke-PgTool -Exe $pgRestore -Conn $conn -Arguments @('--list', $DumpFile) | Out-Null

$target = $conn.PSObject.Copy()
$target.Database = $TargetDb
$exists = Test-DatabaseExists -Psql $psql -Conn $conn -Name $TargetDb
$restoreArgs = @('--no-password', '--no-owner', '--no-privileges', '--exit-on-error', '-d', $TargetDb)

if (-not $exists) {
    Write-Host "Creating database $(Format-Conn $conn $TargetDb)"
    Invoke-PgTool -Exe $createdb -Conn $conn -Arguments @('--no-password', $TargetDb) | Out-Null
}
else {
    $tables = Get-UserTableCount -Psql $psql -Conn $conn -Name $TargetDb
    if ($tables -gt 0 -and -not $Force) {
        throw "REFUSED: database '$TargetDb' already exists and has $tables tables. Use a new target name or -Force to replace its contents."
    }
    if ($tables -gt 0) {
        Write-Warning "Replacing existing objects in '$TargetDb' (--clean --if-exists)."
        $restoreArgs = @('--clean', '--if-exists', '--single-transaction') + $restoreArgs
    }
}

Write-Host "Restoring $DumpFile -> $(Format-Conn $conn $TargetDb)"
Invoke-PgTool -Exe $pgRestore -Conn $target -Arguments ($restoreArgs + @($DumpFile)) | Out-Null
$count = Get-UserTableCount -Psql $psql -Conn $conn -Name $TargetDb
Write-Host "OK: restored $count tables into '$TargetDb'"
