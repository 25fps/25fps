param([string]$Base = 'K:\2PIC\C\2PIC\Artist or Title', [string]$GroupsFile = 'C:\2PIC\go_groups.txt',
      [string]$BackupDir = 'K:\2PIC\_tag_backup', [string]$Log = 'C:\2PIC\sk_apply.log')
# ONE SongKong Fix Songs run (preview off) = ONE report.
# Group folders NOT listed in $GroupsFile are set aside in a sibling _hold folder during the run and put back afterwards.
$ErrorActionPreference = 'Stop'
$props = 'C:\Users\SK\AppData\Roaming\SongKong\songkong_fixsongs.properties'
function L($m) { $s = (Get-Date -Format 'HH:mm:ss') + ' ' + $m; Add-Content $Log $s; Write-Host $s }
if (Get-Process SongKong -ErrorAction SilentlyContinue) { throw 'Close SongKong first.' }

$go = @(Get-Content $GroupsFile -Encoding UTF8 | Where-Object { $_ })
$all = @(Get-ChildItem -LiteralPath $Base -Directory | ForEach-Object Name)
$hold = @($all | Where-Object { $_ -notin $go })
$holdDir = Join-Path (Split-Path $Base) ('_hold_' + (Get-Date -Format 'yyyyMMdd_HHmmss'))
L "start: $($go.Count) groups to write, $($hold.Count) groups set aside in $holdDir"

$n = 0
foreach ($g in $go) { foreach ($f in Get-ChildItem -LiteralPath (Join-Path $Base $g) -Filter *.mp3) {
    $d = Join-Path $BackupDir (Join-Path $g $f.Name)
    if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Force (Split-Path $d) | Out-Null; Copy-Item -LiteralPath $f.FullName -Destination $d; $n++ } } }
L "backed up $n more files"

$before = @(Get-ChildItem -LiteralPath $Base -Recurse -Filter *.mp3).Count
try {
    if ($hold.Count) { New-Item -ItemType Directory -Force $holdDir | Out-Null; foreach ($g in $hold) { Move-Item -LiteralPath (Join-Path $Base $g) -Destination (Join-Path $holdDir $g) } }
    (Get-Content $props) -replace '^preview=true$', 'preview=false' | Set-Content $props -Encoding ASCII
    L 'SongKong writing (one run)...'
    (Start-Process 'C:\Program Files\Jthink\SongKong\SongKong.exe' -ArgumentList '-m', ('"' + $Base + '"') -PassThru -WindowStyle Minimized).WaitForExit()
    L 'SongKong finished'
} finally {
    (Get-Content $props) -replace '^preview=false$', 'preview=true' | Set-Content $props -Encoding ASCII
    foreach ($g in $hold) { $s = Join-Path $holdDir $g; if (Test-Path -LiteralPath $s) { Move-Item -LiteralPath $s -Destination (Join-Path $Base $g) } }
    if ((Test-Path $holdDir) -and -not (Get-ChildItem $holdDir -Force)) { Remove-Item $holdDir }
    $after = @(Get-ChildItem -LiteralPath $Base -Recurse -Filter *.mp3).Count
    L ("done; " + ((Select-String $props -Pattern '^preview=').Line) + "; files before=$before after=$after" + $(if ($after -ne $before) { '  *** COUNT MISMATCH - check ' + $holdDir } else { '' }))
}
