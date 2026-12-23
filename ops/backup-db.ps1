<#
.SYNOPSIS
  Read-only pg_dump (custom format) of the Aarogya Drishti database to backups\<db>-<yyyyMMdd-HHmmss>[-label].dump

.EXAMPLE
  .\ops\backup-db.ps1                        # uses $env:DATABASE_URL or backend\.env, keeps last 14
  .\ops\backup-db.ps1 -Keep 30 -Label pre-003 # labelled backups are never pruned automatically
  .\ops\backup-db.ps1 -DatabaseUrl "postgresql://user:pass@host:5432/aarogya_drishti" -OutDir D:\pg-backups
#>
[CmdletBinding()]
param(
    [string]$DatabaseUrl,
    [string]$OutDir,
    [ValidateRange(1, 10000)][int]$Keep = 14,
    [ValidatePattern('^[A-Za-z0-9_.-]*$')][string]$Label = '',
    [string]$PgBin
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\PgCommon.ps1')

$conn = ConvertFrom-DatabaseUrl (Resolve-DatabaseUrl $DatabaseUrl)
$bin = Find-PgBin $PgBin
$pgDump = Get-PgTool $bin 'pg_dump'
if (-not $OutDir) { $OutDir = Join-Path (Get-RepoRoot) 'backups' }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$name = "$($conn.Database)-$stamp"
if ($Label) { $name = "$name-$Label" }
$file = Join-Path $OutDir "$name.dump"
$partial = "$file.partial"

Write-Host "Backing up $(Format-Conn $conn) -> $file"
try {
    Invoke-PgTool -Exe $pgDump -Conn $conn -ReadOnly -Arguments @('-Fc', '-Z', '6', '--no-password', '-d', $conn.Database, '-f', $partial) | Out-Null
    Move-Item -LiteralPath $partial -Destination $file -Force
}
catch {
    Remove-Item -LiteralPath $partial -Force -ErrorAction SilentlyContinue
    throw
}
$size = [math]::Round((Get-Item -LiteralPath $file).Length / 1KB, 1)
Write-Host "OK: $file ($size KB)"

# Retention: only unlabelled, timestamp-named dumps of this database are pruned.
$pattern = '^' + [regex]::Escape($conn.Database) + '-\d{8}-\d{6}\.dump$'
$old = Get-ChildItem -LiteralPath $OutDir -File | Where-Object { $_.Name -match $pattern } |
    Sort-Object Name -Descending | Select-Object -Skip $Keep
foreach ($f in $old) {
    Remove-Item -LiteralPath $f.FullName -Force
    Write-Host "Pruned old backup: $($f.Name)"
}

Write-Output $file
