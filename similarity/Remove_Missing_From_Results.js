/*
Similarity - Remove Missing Files From Audio Results
Drops every pair whose file no longer exists (e.g. moved by move_groups.bat), so no rescan is needed.
Read-only on disk: nothing is moved, deleted or retagged. Marks in the Audio Results tab are reset.
*/

var existsCache = {};
function exists(path) {
    var k = String(path).toLowerCase();
    if (existsCache[k] !== undefined) return existsCache[k];
    var ok = false;
    try { var f = openFile(path, "r"); f.close(); ok = true; } catch (e) { ok = false; }
    return (existsCache[k] = ok);
}
function score(v) {
    if (typeof v !== "number" || isNaN(v)) return -1;
    return (v > 1 || v < -1) ? v / 100 : v;   // add() expects 0..1
}

var dups = results.audio.dups, keep = [], dropped = 0, files = 0, missing = 0;
for (var i = 0; i < dups.length; i++) {
    var p = dups[i];
    if (!p.item1 || !p.item2) continue;
    if (exists(p.item1.path) && exists(p.item2.path)) keep.push(p); else dropped++;
}
for (var k in existsCache) { files++; if (!existsCache[k]) missing++; }

if (!dups.length) {
    log("No pairs in Audio Results - nothing to do.");
} else if (missing === files || keep.length === 0) {
    log("ABORTED: no listed file could be found on disk. Results left unchanged.");
} else if (!dropped) {
    log("All " + dups.length + " pairs still exist - results left unchanged.");
} else {
    results.audio.clear();
    for (var j = 0; j < keep.length; j++)
        results.audio.add(keep[j].item1.path, keep[j].item2.path,
            { tags: score(keep[j].tags), content: score(keep[j].content), precise: score(keep[j].precise) });
    log("Files checked=" + files + ", missing=" + missing + ", pairs removed=" + dropped + ", pairs kept=" + keep.length);
}
