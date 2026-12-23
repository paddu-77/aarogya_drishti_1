# Shared helpers for ops/*.ps1. Dot-source only. Compatible with Windows PowerShell 5.1 and PowerShell 7.
# Passwords are passed to PostgreSQL tools only through PGPASSWORD, set for the duration of one tool call
# and restored afterwards, so nothing leaks into the calling session and nothing is printed.

$script:RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
if (-not (Test-Path (Join-Path $script:RepoRoot 'backend'))) { $script:RepoRoot = Split-Path -Parent $PSScriptRoot }

function Get-RepoRoot { return $script:RepoRoot }

function Resolve-DatabaseUrl {
    param([string]$DatabaseUrl)
    if ($DatabaseUrl) { return $DatabaseUrl }
    if ($env:DATABASE_URL) { return $env:DATABASE_URL }
    $envFile = Join-Path $script:RepoRoot 'backend\.env'
    if (Test-Path $envFile) {
        foreach ($line in Get-Content -LiteralPath $envFile) {
            if ($line -match '^\s*DATABASE_URL\s*=\s*(.+?)\s*$') {
                return $Matches[1].Trim('"').Trim("'")
            }
        }
    }
    throw 'No database connection: pass -DatabaseUrl, set $env:DATABASE_URL, or define DATABASE_URL in backend/.env'
}

function ConvertFrom-DatabaseUrl {
    param([Parameter(Mandatory)][string]$Url)
    if ($Url -notmatch '^postgres(ql)?://') { throw 'DATABASE_URL must start with postgresql://' }
    $uri = [System.Uri]$Url
    $user = ''; $password = ''
    if ($uri.UserInfo) {
        $parts = $uri.UserInfo.Split(':', 2)
        $user = [System.Uri]::UnescapeDataString($parts[0])
        if ($parts.Count -gt 1) { $password = [System.Uri]::UnescapeDataString($parts[1]) }
    }
    $sslmode = $null
    if ($uri.Query -match '(?:^\?|&)sslmode=([^&]+)') { $sslmode = $Matches[1] }
    $port = 5432
    if ($uri.Port -gt 0) { $port = $uri.Port }
    return [pscustomobject]@{
        Host     = $uri.Host
        Port     = $port
        User     = $user
        Password = $password
        Database = [System.Uri]::UnescapeDataString($uri.AbsolutePath.TrimStart('/'))
        SslMode  = $sslmode
    }
}

function Find-PgBin {
    param([string]$PgBin)
    if ($PgBin) {
        if (-not (Test-Path (Join-Path $PgBin 'pg_dump.exe')) -and -not (Test-Path (Join-Path $PgBin 'pg_dump'))) { throw "pg_dump not found in $PgBin" }
        return $PgBin
    }
    if ($env:PG_BIN) { return $env:PG_BIN }
    $cmd = Get-Command pg_dump -ErrorAction SilentlyContinue
    if ($cmd) { return Split-Path -Parent $cmd.Source }
    $candidates = Get-ChildItem 'C:\Program Files\PostgreSQL' -Directory -ErrorAction SilentlyContinue |
        Sort-Object { [int]($_.Name -replace '\D', '0') } -Descending
    foreach ($c in $candidates) {
        $bin = Join-Path $c.FullName 'bin'
        if (Test-Path (Join-Path $bin 'pg_dump.exe')) { return $bin }
    }
    throw 'PostgreSQL client tools not found. Pass -PgBin "C:\Program Files\PostgreSQL\18\bin" or add it to PATH.'
}

function Get-PgTool {
    param([Parameter(Mandatory)][string]$Bin, [Parameter(Mandatory)][string]$Name)
    $exe = Join-Path $Bin "$Name.exe"
    if (Test-Path $exe) { return $exe }
    $plain = Join-Path $Bin $Name
    if (Test-Path $plain) { return $plain }
    throw "$Name not found in $Bin"
}

# Runs a PostgreSQL client tool with connection info in environment variables only for this call.
# -ReadOnly forces every transaction of this session to be read-only (used for the live database).
function Invoke-PgTool {
    param(
        [Parameter(Mandatory)][string]$Exe,
        [Parameter(Mandatory)]$Conn,
        [string[]]$Arguments = @(),
        [switch]$ReadOnly,
        [switch]$AllowFailure
    )
    $names = 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGSSLMODE', 'PGOPTIONS', 'PGCONNECT_TIMEOUT'
    $saved = @{}
    foreach ($n in $names) { $saved[$n] = [Environment]::GetEnvironmentVariable($n, 'Process') }
    $prevEap = $ErrorActionPreference
    try {
        [Environment]::SetEnvironmentVariable('PGHOST', $Conn.Host, 'Process')
        [Environment]::SetEnvironmentVariable('PGPORT', [string]$Conn.Port, 'Process')
        [Environment]::SetEnvironmentVariable('PGUSER', $Conn.User, 'Process')
        [Environment]::SetEnvironmentVariable('PGPASSWORD', $Conn.Password, 'Process')
        [Environment]::SetEnvironmentVariable('PGSSLMODE', $Conn.SslMode, 'Process')
        [Environment]::SetEnvironmentVariable('PGCONNECT_TIMEOUT', '10', 'Process')
        if ($ReadOnly) { [Environment]::SetEnvironmentVariable('PGOPTIONS', '-c default_transaction_read_only=on', 'Process') }
        else { [Environment]::SetEnvironmentVariable('PGOPTIONS', $null, 'Process') }

        $ErrorActionPreference = 'Continue'
        $output = & $Exe @Arguments 2>&1
        $code = $LASTEXITCODE
        $lines = @($output | ForEach-Object { "$_" })
        if ($code -ne 0 -and -not $AllowFailure) {
            $tool = Split-Path -Leaf $Exe
            throw "$tool failed (exit $code):`n" + ($lines -join "`n")
        }
        return [pscustomobject]@{ ExitCode = $code; Output = $lines }
    }
    finally {
        $ErrorActionPreference = $prevEap
        foreach ($n in $names) { [Environment]::SetEnvironmentVariable($n, $saved[$n], 'Process') }
    }
}

function Test-ValidDbName {
    param([Parameter(Mandatory)][string]$Name)
    if ($Name -notmatch '^[A-Za-z_][A-Za-z0-9_]{0,62}$') { throw "Invalid database name '$Name' (letters, digits, underscore; max 63)" }
}

function Test-DatabaseExists {
    param([Parameter(Mandatory)][string]$Psql, [Parameter(Mandatory)]$Conn, [Parameter(Mandatory)][string]$Name)
    Test-ValidDbName $Name
    $r = Invoke-PgTool -Exe $Psql -Conn $Conn -ReadOnly -Arguments @('-X', '-At', '-d', 'postgres', '-c', "SELECT 1 FROM pg_database WHERE datname = '$Name'")
    return (($r.Output -join '').Trim() -eq '1')
}

function Get-UserTableCount {
    param([Parameter(Mandatory)][string]$Psql, [Parameter(Mandatory)]$Conn, [Parameter(Mandatory)][string]$Name)
    $r = Invoke-PgTool -Exe $Psql -Conn $Conn -ReadOnly -Arguments @('-X', '-At', '-d', $Name, '-c', "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema')")
    return [int](($r.Output -join '').Trim())
}

function Format-Conn {
    param([Parameter(Mandatory)]$Conn, [string]$Database)
    if (-not $Database) { $Database = $Conn.Database }
    return "$($Conn.User)@$($Conn.Host):$($Conn.Port)/$Database"
}
