# Stops all POMS services (used by the installer before files are replaced during an upgrade).
. "$PSScriptRoot\common.ps1"
Stop-ServiceSafe $TunnelServiceName
Stop-ServiceSafe $AppServiceName
Stop-ServiceSafe $PgServiceName
