/*
Similarity - Tag Conflict Grouper
Reads the duplicates CSV, keeps pairs whose ARTIST, ALBUM or TITLE truly conflict,
groups them, marks them, and writes C:\2PIC\move_groups.bat to move each group
into C:\2PIC\Group N\. Run the .bat after checking C:\2PIC\groups_report.csv.

Ignored as "not a conflict": case, punctuation, spacing, accents, "&" vs "and", a leading "The",
"feat. ...", anything in (...) or [...], and a truncated album tag (20+ chars) vs its full form.
  e.g. F.E.A.R. vs F.e.a.r.   Born in the U.S.A. vs Born in the U.s.a. (The Freedom Mix)
*/

var CSV_PATH  = "C:\\2PIC\\dupes.csv";   // copy your exported CSV here
var DEST_ROOT = "C:\\2PIC";

function norm(v) {
    if (v === null || v === undefined) return "";
    if (Object.prototype.toString.call(v) === "[object Array]") v = v.join(" ");
    var s = String(v).toLowerCase();
    if (typeof s.normalize === "function") s = s.normalize("NFD").replace(/[\u0300-\u036F]/g, "");
    return s.replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
        .replace(/\s+(feat\.?|ft\.?|featuring)\s.*$/, "")
        .replace(/&|\+/g, " and ")
        .replace(/\bvol\b\.?/g, "volume")
        .replace(/^\s*the\s+/, "")
        // all ASCII punctuation + Unicode punctuation/symbol blocks (lookalike colons, quotes, dashes, invisible spaces)
        .replace(/[\s\x00-\x2F\x3A-\x40\x5B-\x60\x7B-\x7F\u00A0-\u00BF\u00D7\u00F7\u02B0-\u02FF\u2000-\u2BFF\u3000-\u303F\uFE00-\uFE6F\uFEFF\uFF01-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65]/g, "");
}
function csvQ(v) { return '"' + String(v === null || v === undefined ? "" : v).replace(/"/g, '""') + '"'; }
function batQ(p) { return '"' + String(p).replace(/%/g, "%%") + '"'; }
function tag(item, f) {
    var a = item.audio || {}, t = item.tags || {};
    return (a[f] !== undefined && a[f] !== null && a[f] !== "") ? a[f] : t[f];
}
function key(p) { return String(p).replace(/\//g, "\\").toLowerCase(); }
function winPath(p) { return String(p).replace(/\//g, "\\"); }
function baseName(p) { var s = winPath(p); return s.substring(s.lastIndexOf("\\") + 1); }

// 1. Read CSV pairs (order defines group numbers)
var csvPairs = [];
function parseCsvLine(line) {
    var m = line.match(/^"([^"]+)";"([^"]+)"/);
    if (m) csvPairs.push([m[1], m[2]]);
}
try {
    var f = openFile(CSV_PATH, "r");
    var text = (typeof f.readAll === "function") ? f.readAll() : null;
    if (text !== null) {
        var lines = String(text).split(/\r?\n/);
        for (var i = 0; i < lines.length; i++) parseCsvLine(lines[i]);
    } else {
        var ln;
        while ((ln = f.readLine()) !== null && ln !== undefined && !(f.eof && f.eof() && ln === "")) parseCsvLine(ln);
    }
    f.close();
    log("CSV pairs read: " + csvPairs.length);
} catch (e) {
    log("CSV not read (" + e + ") - falling back to current Similarity results order.");
}

// 2. Index Similarity items by path (tags come from here; CSV has none)
var dups = results.audio.dups, items = {}, pairsFromResults = [];
for (var d = 0; d < dups.length; d++) {
    var p1 = dups[d].item1, p2 = dups[d].item2;
    if (!p1 || !p2) continue;
    items[key(p1.path)] = p1;
    items[key(p2.path)] = p2;
    pairsFromResults.push([p1.path, p2.path]);
}
var pairs = csvPairs.length ? csvPairs : pairsFromResults;

// 3. Find conflicting pairs and union them into groups
var parent = {};
function find(x) { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }
function union(a, b) {
    if (parent[a] === undefined) parent[a] = a;
    if (parent[b] === undefined) parent[b] = b;
    var ra = find(a), rb = find(b);
    if (ra !== rb) parent[rb] = ra;
}
function normField(item, f) { return norm(tag(item, f)); }
// Album: a truncated tag ("...Volume Eleven_ 30 Early") matches the full one ("...Volume Eleven: 30 Early Original Tracks").
// 20-char minimum so short names like "Live" vs "Live in Texas" still count as different albums.
function same(x, y, f) {
    if (x === y) return true;
    if (f !== "album" || Math.min(x.length, y.length) < 20) return false;
    return x.indexOf(y) === 0 || y.indexOf(x) === 0;
}
var order = [], seen = {}, strong = {}, missing = 0, conflicts = 0;
var FIELDS = ["artist", "album", "title"];
for (var i = 0; i < pairs.length; i++) {
    var k1 = key(pairs[i][0]), k2 = key(pairs[i][1]);
    var a = items[k1], b = items[k2];
    if (!a || !b) { missing++; continue; }
    if (k1 === k2) continue;
    var bad = [];
    for (var j = 0; j < FIELDS.length; j++)
        if (!same(normField(a, FIELDS[j]), normField(b, FIELDS[j]), FIELDS[j])) bad.push(FIELDS[j]);
    if (!bad.length) continue;
    conflicts++;
    union(k1, k2);
    if (bad[0] !== "album" || bad.length > 1) { strong[k1] = 1; strong[k2] = 1; }
    if (!seen[k1]) { seen[k1] = 1; order.push(k1); }
    if (!seen[k2]) { seen[k2] = 1; order.push(k2); }
}

// 4. Number groups by first appearance, mark files, write report + .bat
var groupNo = {}, next = 1, groups = [];
for (var i = 0; i < order.length; i++) {
    var r = find(order[i]);
    if (!groupNo[r]) { groupNo[r] = next++; groups[groupNo[r]] = []; }
    groups[groupNo[r]].push(order[i]);
}

var rep = openFile(DEST_ROOT + "\\groups_report.csv", "w");
rep.write("Type;Group;Source;Destination;Artist;Album;Title\r\n");
var bat = openFile(DEST_ROOT + "\\move_groups.bat", "w");
bat.write("@echo off\r\nchcp 65001 >nul\r\n");

// Artist/Title conflicts and album-only conflicts go to separate folders, numbered separately
var counters = { "Artist or Title": 0, "Album only": 0 }, nStrong = 0, nAlbum = 0;
for (var g = 1; g < next; g++) {
    var isStrong = false;
    for (var i = 0; i < groups[g].length; i++) if (strong[groups[g][i]]) isStrong = true;
    var type = isStrong ? "Artist or Title" : "Album only";
    if (isStrong) nStrong++; else nAlbum++;
    var gn = ++counters[type];
    var dir = DEST_ROOT + "\\" + type + "\\Group " + gn;
    bat.write('if not exist ' + batQ(dir) + ' mkdir ' + batQ(dir) + '\r\n');
    var used = {};
    for (var i = 0; i < groups[g].length; i++) {
        var it = items[groups[g][i]], src = winPath(it.path), name = baseName(src);
        var dot = name.lastIndexOf("."), stem = dot > 0 ? name.substring(0, dot) : name, ext = dot > 0 ? name.substring(dot) : "";
        var n = 1;
        while (used[name.toLowerCase()]) name = stem + " (dup" + (++n) + ")" + ext;
        used[name.toLowerCase()] = 1;
        var dst = dir + "\\" + name;
        results.audio.mark(it, true);
        rep.write([type, gn, csvQ(src), csvQ(dst), csvQ(tag(it, "artist")), csvQ(tag(it, "album")), csvQ(tag(it, "title"))].join(";") + "\r\n");
        bat.write('if exist ' + batQ(dst) + ' (echo SKIP exists: ' + batQ(dst) + ') else move ' + batQ(src) + ' ' + batQ(dst) + '\r\n');
    }
}
bat.write("echo Done.\r\npause\r\n");
bat.close();
rep.close();

log("Pairs checked=" + pairs.length + ", not in results=" + missing +
    ", conflicting pairs=" + conflicts + ", groups=" + (next - 1) + " (artist/title=" + nStrong +
    ", album only=" + nAlbum + "), files=" + order.length);
log("Review " + DEST_ROOT + "\\groups_report.csv then run " + DEST_ROOT + "\\move_groups.bat");
