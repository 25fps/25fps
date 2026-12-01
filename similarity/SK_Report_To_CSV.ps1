param([Parameter(Mandatory)][string]$ReportDir, [Parameter(Mandatory)][string]$MusicDir, [string]$OutCsv = 'C:\2PIC\sk_proposals.csv')
# Read-only: turns a SongKong Fix Songs (preview) report into one row per file: current tags vs SongKong match.

Add-Type -AssemblyName System.Web
function Dec($s) { [System.Web.HttpUtility]::HtmlDecode($s).Trim() }

# 1. SongKong matches, keyed by full path (MusicBrainz rows win over Discogs rows)
$match = @{}
foreach ($src in 'musicbrainz', 'discogs') {
    foreach ($f in Get-ChildItem $ReportDir -Filter "*_$($src)_*_*.html") {
        $h = Get-Content $f.FullName -Raw -Encoding UTF8
        $album = if ($h -match '<b>Album</b></td><td>([^<]*)<') { Dec $Matches[1] } else { '' }
        $rel   = if ($h -match '<b>(MB Release Id|Discogs Release Id)</b></td><td>(?:<a[^>]*>)?([^<]*)<') { Dec $Matches[2] } else { '' }
        $rows = [regex]::Matches($h, '<tr><td>([^<]*)</td><td>([^<]*)</td><td>([^<]*)</td><td>([^<]+)</td><td><audio[^>]*>\s*<source src="[^"]*?url=([^"&]+)')
        foreach ($r in $rows) {
            $path = [uri]::UnescapeDataString($r.Groups[5].Value.Replace('+', ' '))
            if ($match.ContainsKey($path.ToLower()) -and $match[$path.ToLower()].Source -eq 'musicbrainz') { continue }
            $match[$path.ToLower()] = [pscustomobject]@{ Source = $src; Track = Dec $r.Groups[1].Value; Artist = Dec $r.Groups[2].Value; Title = Dec $r.Groups[3].Value; Album = $album; ReleaseId = $rel }
        }
    }
}

# 2. Current tags via Windows shell properties
$shell = New-Object -ComObject Shell.Application
$col = @{}
$probe = $shell.Namespace((Get-ChildItem $MusicDir -Recurse -Filter *.mp3 | Select-Object -First 1).DirectoryName)
for ($i = 0; $i -lt 320; $i++) { $n = $probe.GetDetailsOf($null, $i); if ($n -and -not $col.ContainsKey($n)) { $col[$n] = $i } }
$cA = $col['Contributing artists']; $cT = $col['Title']; $cB = $col['Album']; $cC = $col['Comments']

$out = foreach ($file in Get-ChildItem $MusicDir -Recurse -Filter *.mp3 | Sort-Object FullName) {
    $ns = $shell.Namespace($file.DirectoryName); $it = $ns.ParseName($file.Name)
    $m = $match[$file.FullName.ToLower()]
    [pscustomobject]@{
        Group = $file.Directory.Name; File = $file.Name
        Cur_Artist = $ns.GetDetailsOf($it, $cA); Cur_Title = $ns.GetDetailsOf($it, $cT); Cur_Album = $ns.GetDetailsOf($it, $cB)
        Comment = $ns.GetDetailsOf($it, $cC)
        SK_Source = if ($m) { $m.Source } else { 'NOT MATCHED' }
        SK_Artist = $m.Artist; SK_Title = $m.Title; SK_Album = $m.Album; SK_Track = $m.Track; SK_ReleaseId = $m.ReleaseId
        Path = $file.FullName
    }
}

# 3. Flags: does SongKong change artist/title, and do all matched files in the group agree?
function N($s) { ("$s".ToLower() -replace '\(.*?\)|\[.*?\]', '' -replace '\s*;.*$', '' -replace '\s+(feat\.?|ft\.?|featuring)\s.*$', '' -replace '[^\p{L}\p{Nd}]', '') }
foreach ($g in $out | Group-Object Group) {
    $sk = @($g.Group | Where-Object SK_Source -ne 'NOT MATCHED' | ForEach-Object { (N $_.SK_Artist) + '|' + (N $_.SK_Title) } | Sort-Object -Unique)
    foreach ($row in $g.Group) {
        $agree = if ($sk.Count -eq 0) { 'none matched' } elseif ($sk.Count -eq 1) { 'yes' } else { 'NO' }
        $chg = if ($row.SK_Source -eq 'NOT MATCHED') { '' } else { @(if ((N $row.Cur_Artist) -ne (N $row.SK_Artist)) { 'artist' }; if ((N $row.Cur_Title) -ne (N $row.SK_Title)) { 'title' }) -join '+' }
        $row | Add-Member NoteProperty Group_Agrees $agree
        $row | Add-Member NoteProperty SK_Changes $chg
    }
}

$out | Select-Object Group, File, Cur_Artist, Cur_Title, Cur_Album, SK_Changes, SK_Artist, SK_Title, SK_Album, SK_Track, Group_Agrees, SK_Source, SK_ReleaseId, Comment, Path |
    Export-Csv $OutCsv -NoTypeInformation -Encoding UTF8
$tot = $out.Count; $um = @($out | Where-Object SK_Source -eq 'NOT MATCHED').Count; $ch = @($out | Where-Object SK_Changes).Count
$dis = @($out | Where-Object Group_Agrees -eq 'NO' | Select-Object -Expand Group -Unique).Count
"files=$tot matched=$($tot-$um) notMatched=$um artistOrTitleWouldChange=$ch groupsWhereSongKongDisagrees=$dis -> $OutCsv"
