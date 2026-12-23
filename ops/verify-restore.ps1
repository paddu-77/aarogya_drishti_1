<#
.SYNOPSIS
  Restore drill: back up the live DB (read-only), restore into scratch DB aarogya_drishti_restore_test,
  compare exact row counts of every table, print PASS/FAIL, then drop ONLY the scratch database.

.EXAMPLE
  .\ops\verify-restore.ps1                          # fresh backup of the live DB, then verify it
  .\ops\verify-restore.ps1 -DumpFile backups\aarogya_drishti-20261031-110519.dump -SkipRowCountMatch
  .\ops\verify-restore.ps1 -KeepScratch             # leave the scratch DB for manual inspection

.NOTES
  Exit code 0 = PASS, 1 = FAIL. Row counts are compared against the live DB at the time of the check, so when
  verifying an older -DumpFile use -SkipRowCountMatch (checks only that every table restored and is readable).
#>
[CmdletBinding()]
param(
    [string]$DatabaseUrl,
    [string]$DumpFile,
    [string]$PgBin,
    [int]$Keep = 14,
    [switch]$KeepScratch,
    [switch]$SkipRowCountMatch
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\PgCommon.ps1')

$ScratchDb = 'aarogya_drishti_restore_test'

$url = Resolve-DatabaseUrl $DatabaseUrl
$live = ConvertFrom-DatabaseUrl $url
if ($live.Database -ieq $ScratchDb) { throw "DATABASE_URL points at the scratch database '$ScratchDb'; refusing." }
$bin = Find-PgBin $PgBin
$psql = Get-PgTool $bin 'psql'
$dropdb = Get-PgTool $bin 'dropdb'
$scratch = $live.PSObject.Copy()
$scratch.Database = $ScratchDb

# Exact count(*) for every base table, in one read-only statement.
$countSql = @"
SELECT t.table_schema || '.' || t.table_name,
       (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', t.table_schema, t.table_name), false, true, '')))[1]::text
FROM information_schema.tables t
WHERE t.table_type = 'BASE TABLE' AND t.table_schema NOT IN ('pg_catalog', 'information_schema')
ORDER BY 1;
"@

function Get-RowCounts([object]$Conn, [string]$Db, [switch]$ReadOnly) {
    $r = Invoke-PgTool -Exe $psql -Conn $Conn -ReadOnly:$ReadOnly -Arguments @('-X', '-At', '-F', '|', '--no-password', '-v', 'ON_ERROR_STOP=1', '-d', $Db, '-c', $countSql)
    $map = [ordered]@{}
    foreach ($line in $r.Output) {
        if ($line -match '^(.+)\|(\d+)$') { $map[$Matches[1]] = [long]$Matches[2] }
    }
    return $map
}

function Remove-ScratchDb {
    # Hard guard: this function can only ever drop the scratch database.
    if ($ScratchDb -ne 'aarogya_drishti_restore_test' -or $ScratchDb -ieq $live.Database) { throw 'Scratch DB guard failed; not dropping anything.' }
    Invoke-PgTool -Exe $dropdb -Conn $live -Arguments @('--no-password', '--if-exists', $ScratchDb) | Out-Null
}

$started = Get-Date
Write-Host "Live database : $(Format-Conn $live)"
Write-Host "Scratch target: $(Format-Conn $live $ScratchDb)"

if (Test-DatabaseExists -Psql $psql -Conn $live -Name $ScratchDb) {
    Write-Host "Dropping leftover scratch database from an earlier run: $ScratchDb"
    Remove-ScratchDb
}

$result = 'FAIL'
try {
    # Live counts are taken before and after the dump. If a table changed while pg_dump ran (app in use),
    # the restored count must lie between the two and is reported as PASS*; otherwise it must match exactly.
    Write-Host "`n[1/4] Counting rows in live database (read-only session)"
    $before = Get-RowCounts $live $live.Database -ReadOnly

    if ($DumpFile) {
        $dump = (Resolve-Path -LiteralPath $DumpFile).Path
        Write-Host "`n[2/4] Using existing dump: $dump"
    }
    else {
        Write-Host "`n[2/4] Backing up live database (read-only pg_dump)"
        $dump = & (Join-Path $PSScriptRoot 'backup-db.ps1') -DatabaseUrl $url -Keep $Keep -PgBin $bin | Select-Object -Last 1
    }
    $after = Get-RowCounts $live $live.Database -ReadOnly

    Write-Host "`n[3/4] Restoring into $ScratchDb"
    & (Join-Path $PSScriptRoot 'restore-db.ps1') -DumpFile $dump -TargetDb $ScratchDb -DatabaseUrl $url -PgBin $bin
    $restoredCounts = Get-RowCounts $scratch $ScratchDb

    Write-Host "`n[4/4] Comparing row counts"
    $names = @($after.Keys) + @($restoredCounts.Keys) | Sort-Object -Unique
    $rows = foreach ($n in $names) {
        $b = $null; $l = $null; $r = $null
        if ($before.Contains($n)) { $b = $before[$n] }
        if ($after.Contains($n)) { $l = $after[$n] }
        if ($restoredCounts.Contains($n)) { $r = $restoredCounts[$n] }
        if ($null -eq $b) { $b = $l }
        if ($null -eq $r) { $status = 'FAIL (missing in restore)' }
        elseif ($null -eq $l) { $status = 'FAIL (missing in live)' }
        elseif ($SkipRowCountMatch) { $status = 'PASS' }
        elseif ($b -eq $l -and $l -eq $r) { $status = 'PASS' }
        elseif ($b -ne $l -and $r -ge [math]::Min($b, $l) -and $r -le [math]::Max($b, $l)) { $status = 'PASS*' }
        else { $status = 'FAIL' }
        $liveShown = "$l"
        if ($b -ne $l) { $liveShown = "$b->$l" }
        [pscustomobject]@{ Table = $n; Live = $liveShown; Restored = $r; Status = $status }
    }
    $rows | Format-Table -AutoSize | Out-String -Width 200 | Write-Host

    $failed = @($rows | Where-Object { $_.Status -notlike 'PASS*' })
    $changed = @($rows | Where-Object { $_.Status -eq 'PASS*' })
    $liveTotal = ($after.Values | Measure-Object -Sum).Sum
    $restTotal = ($restoredCounts.Values | Measure-Object -Sum).Sum
    Write-Host ("Tables: {0}   Rows live: {1}   Rows restored: {2}   Failures: {3}" -f $names.Count, $liveTotal, $restTotal, $failed.Count)
    if ($changed.Count) { Write-Host "PASS* = live table changed while the dump ran; restored count is within the before/after range." }
    if ($names.Count -gt 0 -and $failed.Count -eq 0) { $result = 'PASS' }
    Write-Host "Dump verified : $dump"
}
finally {
    if ($KeepScratch) {
        Write-Host "`nScratch database kept for inspection: $ScratchDb (drop with: dropdb $ScratchDb)"
    }
    else {
        Write-Host "`nDropping scratch database $ScratchDb"
        try { Remove-ScratchDb } catch { Write-Warning "Could not drop ${ScratchDb}: $($_.Exception.Message)" }
    }
}

$secs = [math]::Round(((Get-Date) - $started).TotalSeconds, 1)
Write-Host "RESULT: $result  ($secs s)"
if ($result -ne 'PASS') { exit 1 }
