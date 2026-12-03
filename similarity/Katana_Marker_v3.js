/*
 * Katana marker v3 - true duplicates in a flat folder of loose files.
 * Groups files that Similarity pairs as the same audio AND whose artist, title, album,
 * track number, edition words and length all match; keeps the best file of each
 * group and marks the rest. Only marks: never moves, deletes or retags a file.
 *
 * Same song = artist + title tags match after ignoring case, accents, punctuation,
 * spacing, "&"/"and" and a leading "The". Files without both tags are compared by
 * filename instead, ignoring copy suffixes " (1)" and " - Copy". The album tag must
 * also be present on both files and match (same normalising), or the pair is held.
 * Best file = lossless over lossy, then higher bitrate, then more tags filled,
 * then a name without a copy suffix, then the shorter, then alphabetical path.
 * A file is marked only if it pairs directly with the kept file, so every song
 * always keeps one copy.
 *
 * A file whose name does not contain its own title tag is held (misnamed or mistagged).
 *
 * LIVE: the Audio Results tab is rebuilt to show only kept file <-> marked copy
 * pairs (SHOW_ONLY_MARKED_PAIRS), so each mark shows which file it duplicates.
 * Held pairs leave the grid; a rescan brings them back.
 * DRY_RUN = false marks; set true to only report what it would mark.
 */
(function () {
    var DRY_RUN = false;
    var MIN_PRECISE = 0.98;
    var MIN_DURATION_RATIO = 0.99;
    var SAMPLES_PER_REASON = 5;
    var SHOW_ONLY_MARKED_PAIRS = true;
    var LOSSLESS = { flac: 1, wav: 1, alac: 1, ape: 1, wv: 1, wavpack: 1, aiff: 1, aif: 1, tta: 1 };
    var EDITION = /\b(live|remix(?:ed)?|mix|edit|version|demo|acoustic|instrumental|karaoke|extended|radio|remaster(?:ed)?|mono|stereo|unplugged|session|take|alt(?:ernate)?|explicit|clean|cover|reprise|dub|vip|bootleg|rehearsal)\b/g;
    var COPY_SUFFIX = /(\s*\(\d+\)|\s+-\s+copy(\s*\(\d+\))?)+$/;

    function str(v) {
        if (v === null || v === undefined) return "";
        if (Object.prototype.toString.call(v) === "[object Array]") return v.join(" ");
        return String(v);
    }
    function key(p) { return str(p).replace(/\//g, "\\").toLowerCase(); }
    function field(item, f) {
        var a = item.audio || {}, t = item.tags || {};
        return str(a[f] !== undefined && a[f] !== null && a[f] !== "" ? a[f] : t[f]).replace(/^\s+|\s+$/g, "");
    }
    function fold(s) {
        s = str(s).toLowerCase();
        if (typeof s.normalize === "function") s = s.normalize("NFD").replace(/[\u0300-\u036F]/g, "");
        return s;
    }
    function norm(s) {
        return fold(s).replace(/&|\+/g, " and ").replace(/^\s*the\s+/, "").replace(/[^a-z0-9]+/g, "");
    }
    function stem(path) {
        var s = str(path).replace(/\//g, "\\");
        s = s.substring(s.lastIndexOf("\\") + 1);
        return s.replace(/\.[^.]+$/, "");
    }
    function hasCopySuffix(path) { return COPY_SUFFIX.test(fold(stem(path))); }
    function trackOf(item) {
        var t = parseInt(field(item, "track"), 10);
        if (t > 0) return t;
        var m = stem(item.path).match(/^\s*(\d{1,3})(?=\s*[-._ )])/);
        return m ? parseInt(m[1], 10) : null;
    }
    function nameOf(item) {
        return norm(fold(stem(item.path)).replace(COPY_SUFFIX, "").replace(/^\s*\d{1,3}\s*[-._ )]+\s*/, ""));
    }
    function identity(item) {
        var artist = norm(field(item, "artist")), title = norm(field(item, "title"));
        return artist && title ? { by: "tags", id: artist + "|" + title } : { by: "name", id: nameOf(item) };
    }
    function editions(item) {
        var words = (fold(stem(item.path).replace(COPY_SUFFIX, "")) + " " + fold(field(item, "title"))).match(EDITION) || [];
        var seen = {}, out = [];
        for (var i = 0; i < words.length; i++) if (!seen[words[i]]) { seen[words[i]] = 1; out.push(words[i]); }
        return out.sort().join("|");
    }
    function nameMatchesTitle(item) {
        var title = norm(field(item, "title"));
        return !title || nameOf(item).indexOf(title) >= 0;
    }
    function score(v) {
        if (typeof v !== "number" || isNaN(v)) return -1;
        return v > 1 ? v / 100 : v;
    }
    function num(item, f) { var n = Number(field(item, f)); return n > 0 ? n : 0; }

    function check(pair) {
        var a = pair.item1, b = pair.item2;
        if (typeof pair.precise !== "number" || pair.precise < MIN_PRECISE) return "precise_below_" + MIN_PRECISE;
        var d1 = num(a, "duration"), d2 = num(b, "duration");
        if (!d1 || !d2) return "duration_unknown";
        if (Math.min(d1, d2) / Math.max(d1, d2) < MIN_DURATION_RATIO) return "duration_differs";
        var ia = identity(a), ib = identity(b);
        if (ia.by !== ib.by) { ia = { id: nameOf(a) }; ib = { id: nameOf(b) }; }
        if (!ia.id || !ib.id) return "no_name_to_compare";
        if (ia.id !== ib.id) return ia.by === "tags" ? "artist_or_title_differs" : "filename_differs";
        var al1 = norm(field(a, "album")), al2 = norm(field(b, "album"));
        if (!al1 || !al2) return "album_unknown";
        if (al1 !== al2) return "album_differs";
        if (!nameMatchesTitle(a) || !nameMatchesTitle(b)) return "filename_not_its_title";
        var t1 = trackOf(a), t2 = trackOf(b);
        if ((t1 !== null || t2 !== null) && t1 !== t2) return "track_number_differs";
        if (editions(a) !== editions(b)) return "edition_words_differ";
        if (!num(a, "bitrate") || !num(b, "bitrate")) return "bitrate_unknown";
        return "";
    }

    // Positive when x is the better file.
    function better(x, y) {
        var lx = LOSSLESS[fold(field(x, "format"))] ? 1 : 0, ly = LOSSLESS[fold(field(y, "format"))] ? 1 : 0;
        if (lx !== ly) return lx - ly;
        if (num(x, "bitrate") !== num(y, "bitrate")) return num(x, "bitrate") - num(y, "bitrate");
        var fx = 0, fy = 0, tf = ["artist", "title", "album", "year", "genre", "track"];
        for (var i = 0; i < tf.length; i++) { if (field(x, tf[i])) fx++; if (field(y, tf[i])) fy++; }
        if (fx !== fy) return fx - fy;
        var cx = hasCopySuffix(x.path) ? 1 : 0, cy = hasCopySuffix(y.path) ? 1 : 0;
        if (cx !== cy) return cy - cx;
        var sx = stem(x.path).length, sy = stem(y.path).length;
        if (sx !== sy) return sy - sx;
        return key(x.path) < key(y.path) ? 1 : -1;
    }

    function describe(item) {
        return stem(item.path) + " [" + field(item, "bitrate") + ", " + field(item, "duration") + ", " +
            field(item, "artist") + " - " + field(item, "title") + "]";
    }

    if (typeof results === "undefined" || !results.audio || !results.audio.dups ||
        typeof results.audio.mark !== "function" || typeof results.audio.ismarked !== "function") {
        log("Katana v3 stopped: Audio Results or mark/ismarked unavailable.");
        return;
    }

    var dups = results.audio.dups, items = {}, edges = {}, parent = {};
    var reasons = {}, samples = {}, seenPair = {}, unique = 0, preMarked = 0;

    function tally(reason, pair) {
        reasons[reason] = (reasons[reason] || 0) + 1;
        samples[reason] = samples[reason] || [];
        if (pair && samples[reason].length < SAMPLES_PER_REASON)
            samples[reason].push("precise=" + pair.precise + " | " + describe(pair.item1) + "  <->  " + describe(pair.item2));
    }
    function find(x) { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }

    for (var i = 0; i < dups.length; i++) {
        var pair = dups[i];
        if (!pair || !pair.item1 || !pair.item2 || !pair.item1.path || !pair.item2.path) { tally("incomplete_row", null); continue; }
        var k1 = key(pair.item1.path), k2 = key(pair.item2.path);
        if (k1 === k2) continue;
        var pk = k1 < k2 ? k1 + "|" + k2 : k2 + "|" + k1;
        if (seenPair[pk]) continue;
        seenPair[pk] = 1;
        unique++;
        if (!items[k1]) { items[k1] = pair.item1; if (results.audio.ismarked(pair.item1)) preMarked++; }
        if (!items[k2]) { items[k2] = pair.item2; if (results.audio.ismarked(pair.item2)) preMarked++; }
        var why = check(pair);
        if (why) { tally(why, pair); continue; }
        tally("same", pair);
        (edges[k1] = edges[k1] || {})[k2] = pair;
        (edges[k2] = edges[k2] || {})[k1] = pair;
        if (parent[k1] === undefined) parent[k1] = k1;
        if (parent[k2] === undefined) parent[k2] = k2;
        parent[find(k2)] = find(k1);
    }

    log("Katana v3 " + (DRY_RUN ? "DRY RUN - nothing will be marked" : "LIVE") +
        ". Rows: " + dups.length + ", unique pairs: " + unique);
    if (preMarked) {
        log("WARNING: " + preMarked + " files are already marked; they would be moved too.");
        if (!DRY_RUN) { log("Katana v3 stopped: clear marks first with results.audio.unmark() (no argument)."); return; }
    }

    var groups = {};
    for (var k in parent) if (parent.hasOwnProperty(k)) (groups[find(k)] = groups[find(k)] || []).push(k);

    var nGroups = 0, notDirect = 0, marked = 0, failed = 0, keepers = [], plan = [];
    for (var g in groups) {
        if (!groups.hasOwnProperty(g)) continue;
        var members = groups[g], best = members[0];
        nGroups++;
        for (var j = 1; j < members.length; j++) if (better(items[members[j]], items[best]) > 0) best = members[j];
        keepers.push(best);
        for (j = 0; j < members.length; j++) {
            var m = members[j];
            if (m === best) continue;
            if (!edges[best][m]) { notDirect++; continue; }
            plan.push({ keep: best, dup: m, pair: edges[best][m] });
        }
    }

    var live = items;
    if (!DRY_RUN && plan.length) {
        if (SHOW_ONLY_MARKED_PAIRS) {
            results.audio.clear();
            for (var a = 0; a < plan.length; a++) {
                var pp = plan[a].pair;
                results.audio.add(items[plan[a].keep].path, items[plan[a].dup].path,
                    { tags: score(pp.tags), content: score(pp.content), precise: score(pp.precise) });
            }
            live = {};
            var shown = results.audio.dups;
            for (var b = 0; b < shown.length; b++) {
                if (!shown[b] || !shown[b].item1 || !shown[b].item2) continue;
                live[key(shown[b].item1.path)] = shown[b].item1;
                live[key(shown[b].item2.path)] = shown[b].item2;
            }
            log("Audio Results rebuilt: " + plan.length + " pairs, each kept file next to its marked copy.");
        }
        for (var c = 0; c < plan.length; c++) {
            var it = live[plan[c].dup];
            if (!it) { failed++; log("MARK FAILED (not in grid): " + items[plan[c].dup].path); continue; }
            results.audio.mark(it, true);
            if (results.audio.ismarked(it)) marked++;
            else { failed++; log("MARK FAILED: " + it.path); }
        }
    }

    log("---- Pair verdicts ----");
    for (var r in reasons) {
        if (!reasons.hasOwnProperty(r)) continue;
        log(r + ": " + reasons[r]);
        for (var s = 0; s < samples[r].length; s++) log("    e.g. " + samples[r][s]);
    }
    var keptMarked = 0;
    if (!DRY_RUN) {
        for (var q = 0; q < keepers.length; q++) {
            var kept = live[keepers[q]] || items[keepers[q]];
            if (results.audio.ismarked(kept)) { keptMarked++; log("SAFETY: kept file is marked: " + kept.path); }
        }
        log(keptMarked ? "SAFETY FAILURE: " + keptMarked + " kept files are marked. Do NOT move; unmark all and investigate."
                       : "Safety check passed: no kept file is marked.");
    }
    log("Groups of true duplicates: " + nGroups + "; files kept: " + nGroups +
        "; " + (DRY_RUN ? "would mark: " + plan.length : "marked and verified: " + marked + ", mark failures: " + failed) +
        "; left unmarked (not paired directly with the kept file): " + notDirect + ".");
}());
