/*
Similarity - Tag Conflict Commenter
Finds duplicate pairs whose ARTIST, ALBUM or TITLE truly conflict, groups them, MARKS them and writes
the group and reason into each file's COMMENT tag, e.g.  [2PIC Group 17: artist+title]
Any existing comment is kept after the prefix; re-running replaces the old [2PIC ...] prefix.
Nothing is moved: select the marked files and use Similarity's own Move.

Ignored as "not a conflict": case, punctuation, spacing, accents, "&" vs "and", a leading "The",
"Vol." vs "Volume", "feat. ...", anything in (...) or [...], and a truncated album tag (20+ chars).

Run Remove_Missing_From_Results.js first if files were moved outside Similarity since the last scan.
*/

var TEST_GROUPS = 0;                         // 0 = all groups; N = only the first N groups
var REPORT = "C:\\2PIC\\groups_report.csv";  // folder must exist; set "" for no report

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
        .replace(/[\s\x00-\x2F\x3A-\x40\x5B-\x60\x7B-\x7F\u00A0-\u00BF\u00D7\u00F7\u02B0-\u02FF\u2000-\u2BFF\u3000-\u303F\uFE00-\uFE6F\uFEFF\uFF01-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65]/g, "");
}
function tag(item, f) {
    var a = item.audio || {}, t = item.tags || {};
    return (a[f] !== undefined && a[f] !== null && a[f] !== "") ? a[f] : t[f];
}
function same(x, y, f) {
    if (x === y) return true;
    if (f !== "album" || Math.min(x.length, y.length) < 20) return false;
    return x.indexOf(y) === 0 || y.indexOf(x) === 0;
}
function key(p) { return String(p).replace(/\//g, "\\").toLowerCase(); }
function csvQ(v) { return '"' + String(v === null || v === undefined ? "" : v).replace(/"/g, '""') + '"'; }

// 1. Conflicting pairs -> union into groups; collect reasons per file
var dups = results.audio.dups, items = {}, parent = {}, reasons = {}, order = [], conflicts = 0;
function find(x) { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }
var FIELDS = ["artist", "album", "title"];
for (var i = 0; i < dups.length; i++) {
    var a = dups[i].item1, b = dups[i].item2;
    if (!a || !b) continue;
    var k1 = key(a.path), k2 = key(b.path);
    if (k1 === k2) continue;
    var bad = [];
    for (var j = 0; j < FIELDS.length; j++)
        if (!same(norm(tag(a, FIELDS[j])), norm(tag(b, FIELDS[j])), FIELDS[j])) bad.push(FIELDS[j]);
    if (!bad.length) continue;
    conflicts++;
    var ks = [k1, k2], its = [a, b];
    for (var m = 0; m < 2; m++) {
        if (parent[ks[m]] === undefined) { parent[ks[m]] = ks[m]; items[ks[m]] = its[m]; reasons[ks[m]] = {}; order.push(ks[m]); }
        for (var j = 0; j < bad.length; j++) reasons[ks[m]][bad[j]] = 1;
    }
    var r1 = find(k1), r2 = find(k2);
    if (r1 !== r2) parent[r2] = r1;
}

// 2. Number groups by first appearance; group reason = all fields that conflict anywhere in the group
var groupNo = {}, groups = [], next = 1;
for (var i = 0; i < order.length; i++) {
    var r = find(order[i]);
    if (!groupNo[r]) { groupNo[r] = next++; groups[groupNo[r]] = { files: [], why: {} }; }
    var g = groups[groupNo[r]];
    g.files.push(order[i]);
    for (var f in reasons[order[i]]) g.why[f] = 1;
}

// 3. Mark + write comment tags
var rep = null;
if (REPORT) { try { rep = openFile(REPORT, "w"); rep.write("Group;Reason;Path;Artist;Album;Title;Comment\r\n"); } catch (e) { log("Report not written: " + e); } }
var last = TEST_GROUPS > 0 ? Math.min(TEST_GROUPS, next - 1) : next - 1;
var tagged = 0, failed = 0;
for (var gn = 1; gn <= last; gn++) {
    var why = [];
    for (var j = 0; j < FIELDS.length; j++) if (groups[gn].why[FIELDS[j]]) why.push(FIELDS[j]);
    var prefix = "[2PIC Group " + gn + ": " + why.join("+") + "]";
    for (var i = 0; i < groups[gn].files.length; i++) {
        var it = items[groups[gn].files[i]];
        var old = String(it.tags.comment || "").replace(/^\[2PIC Group [^\]]*\]\s*/, "");
        var val = old ? prefix + " " + old : prefix;
        try {
            it.tags.comment = val;
            if (String(it.tags.comment) === val) tagged++; else { failed++; log("Comment not saved: " + it.path); }
        } catch (e) { failed++; log("Comment failed (" + e + "): " + it.path); }
        results.audio.mark(it, true);
        if (rep) rep.write([gn, why.join("+"), csvQ(it.path), csvQ(tag(it, "artist")), csvQ(tag(it, "album")), csvQ(tag(it, "title")), csvQ(val)].join(";") + "\r\n");
    }
}
if (rep) rep.close();

log("Pairs checked=" + dups.length + ", conflicting pairs=" + conflicts + ", groups=" + (next - 1) +
    (TEST_GROUPS > 0 ? " (TEST: only first " + last + " group tagged)" : "") +
    ", comments written=" + tagged + ", failed=" + failed);
