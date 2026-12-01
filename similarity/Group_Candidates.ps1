param([string]$MusicDir = 'K:\2PIC\C\2PIC\Artist or Title', [string]$OutCsv = 'C:\2PIC\group_candidates.csv', [int]$ToleranceMs = 2000)
# Read-only. Owner rule 13: same recording = artist + title (prefix) and length within 2 seconds.
# For each group: every artist/title seen in the group is a candidate; each file is compared to every candidate's
# MusicBrainz recordings (local copy). Suggestion only where a candidate is within tolerance; otherwise "YOU DECIDE".
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$db = 'musicbrainz-docker-master-db-1'

function NArtist($s) { ("$s" -split ';')[0] -replace '\s+(feat\.?|ft\.?|featuring)\s.*$', '' -replace '[\u2018\u2019]', "'" | ForEach-Object { $_.Trim().ToLower() } }
function NTitle($s)  { ("$s" -replace '\s*[\(\[].*$', '' -replace '[\u2018\u2019]', "'").Trim().ToLower() }

# 1. Files: tags + exact length
$sh = New-Object -ComObject Shell.Application; $col = @{}
$files = Get-ChildItem $MusicDir -Recurse -Filter *.mp3 | Sort-Object FullName
$ns0 = $sh.Namespace($files[0].DirectoryName)
for ($i = 0; $i -lt 320; $i++) { $n = $ns0.GetDetailsOf($null, $i); if ($n -and -not $col.ContainsKey($n)) { $col[$n] = $i } }
$rows = foreach ($f in $files) {
    $ns = $sh.Namespace($f.DirectoryName); $it = $ns.ParseName($f.Name)
    [pscustomobject]@{ Group = $f.Directory.Name; File = $f.Name; Path = $f.FullName
        Artist = $ns.GetDetailsOf($it, $col['Contributing artists']); Title = $ns.GetDetailsOf($it, $col['Title'])
        Ms = [int]($it.ExtendedProperty('System.Media.Duration') / 1e4) }
}

# 2. Candidates per group -> one SQL query against the local MusicBrainz copy
$cand = $rows | ForEach-Object { [pscustomobject]@{ A = NArtist $_.Artist; T = NTitle $_.Title } } | Where-Object { $_.A -and $_.T } | Sort-Object A, T -Unique
$vals = ($cand | ForEach-Object { "('" + $_.A.Replace("'", "''") + "','" + $_.T.Replace("'", "''") + "')" }) -join ",`n"
$sql = @"
create temp table c(a text, t text);
insert into c values
$vals;
select distinct c.a, c.t, ac.name, r.name, coalesce(r.length,-1), r.gid
from c
join musicbrainz.artist_credit_name acn on lower(replace(acn.name, E'\u2019', '''')) = c.a
join musicbrainz.artist_credit ac on ac.id = acn.artist_credit
join musicbrainz.recording r on r.artist_credit = ac.id and lower(replace(r.name, E'\u2019', '''')) like c.t || '%';
"@
$tmp = Join-Path $env:TEMP 'group_candidates.sql'
[IO.File]::WriteAllText($tmp, $sql, (New-Object Text.UTF8Encoding $false))
docker cp $tmp "${db}:/tmp/group_candidates.sql" | Out-Null
$res = docker exec $db psql -U musicbrainz -d musicbrainz_db -q -t -A -F '|' -f /tmp/group_candidates.sql
$recs = foreach ($l in $res) { $p = $l -split '\|'; if ($p.Count -ge 6) { [pscustomobject]@{ A = $p[0]; T = $p[1]; MbArtist = $p[2]; MbTitle = $p[3]; Ms = [int]$p[4]; Gid = $p[5] } } }

# 3. Per file: best recording per candidate in its group; suggestion only within tolerance
$out = foreach ($g in $rows | Group-Object Group) {
    $gc = $g.Group | ForEach-Object { (NArtist $_.Artist) + '|' + (NTitle $_.Title) } | Sort-Object -Unique
    foreach ($f in $g.Group) {
        $best = foreach ($k in $gc) {
            $a, $t = $k -split '\|', 2
            $recs | Where-Object { $_.A -eq $a -and $_.T -eq $t -and $_.Ms -gt 0 } |
                Select-Object *, @{ n = 'Gap'; e = { [math]::Abs($_.Ms - $f.Ms) } } | Sort-Object Gap | Select-Object -First 1
        }
        $best = @($best | Where-Object { $_ } | Sort-Object Gap)
        $within = @($best | Where-Object { $_.Gap -le $ToleranceMs })
        $verdict = if ($within.Count -eq 1) { 'SUGGESTED' } elseif ($within.Count -gt 1) { 'YOU DECIDE (several within 2s)' } elseif ($best.Count) { 'YOU DECIDE (none within 2s)' } else { 'YOU DECIDE (no MusicBrainz recording found)' }
        $pick = if ($within.Count -eq 1) { $within[0] } else { $null }
        [pscustomobject]@{
            Group = $f.Group; File = $f.File; File_Secs = [math]::Round($f.Ms / 1000, 2)
            Cur_Artist = $f.Artist; Cur_Title = $f.Title; Verdict = $verdict
            New_Artist = $pick.MbArtist; New_Title = $pick.MbTitle; New_Gap_Secs = if ($pick) { [math]::Round($pick.Gap / 1000, 2) } else { '' }
            Tag_Changes = if ($pick) { @(if ((NArtist $f.Artist) -ne (NArtist $pick.MbArtist)) { 'artist' }; if ((NTitle $f.Title) -ne (NTitle $pick.MbTitle)) { 'title' }) -join '+' } else { '' }
            Candidates = ($best | ForEach-Object { '{0} - {1} [{2:N1}s, gap {3:N1}s]' -f $_.MbArtist, $_.MbTitle, ($_.Ms / 1000), ($_.Gap / 1000) }) -join ' || '
            New_Recording_Id = $pick.Gid; Path = $f.Path
        }
    }
}
$out | Export-Csv $OutCsv -NoTypeInformation -Encoding UTF8
$n = $out.Count; $s = @($out | Where-Object Verdict -eq 'SUGGESTED').Count; $c = @($out | Where-Object Tag_Changes).Count
"files=$n suggested=$s (of which tags would change=$c) youDecide=$($n-$s) candidates=$($cand.Count) mbRecordings=$(@($recs).Count) -> $OutCsv"
