/*
 * Katana Phase 1 marker v2.
 * Marks the lower-quality file of each Audio Results pair that passes every
 * gate, ready for moving out. Never writes, deletes, moves or retags a media file itself.
 * LIVE mode refuses to run if anything is already marked or the report cannot
 * be written, and afterwards checks that no kept file is marked.
 * Run with DRY_RUN = true first. The log shows how many pairs each check held,
 * with examples. REPORT lists every unique pair with its verdict and which file
 * is (or would be) marked; filter it in Excel. Set DRY_RUN = false to mark.
 */
(function () {
    var DRY_RUN = true;
    var MIN_PRECISE = 0.98;
    var MIN_DURATION_RATIO = 0.99;
    var SAME_FORMAT_ONLY = true;
    var SAMPLES_PER_REASON = 5;
    var REPORT = "C:\\Users\\Public\\katana_v2_report.csv";  // folder must exist; required in LIVE mode
    var LOSSLESS = { "flac": true, "wav": true, "alac": true, "ape": true, "wv": true,
        "wavpack": true, "aiff": true, "aif": true, "tta": true };

    function asString(value) {
        return value === null || typeof value === "undefined" ? "" : String(value);
    }

    function normalized(value) {
        return asString(value).toLowerCase().replace(/\//g, "\\");
    }

    function durationRatio(duration1, duration2) {
        var a = Number(duration1);
        var b = Number(duration2);
        if (!(a > 0) || !(b > 0)) return null;
        return Math.min(a, b) / Math.max(a, b);
    }

    function parentName(path) {
        var value = normalized(path);
        var last = value.lastIndexOf("\\");
        if (last < 0) return "";
        var parent = value.substring(0, last);
        return parent.substring(parent.lastIndexOf("\\") + 1);
    }

    function trackNumber(filename) {
        var match = asString(filename).match(/^\s*([0-9]+)(?=\s*[-._ )])/);
        return match ? parseInt(match[1], 10) : null;
    }

    function editionProfile(path) {
        var text = normalized(path);
        var rules = [
            ["anniversary", /\banniversary\b/],
            ["alternate", /\b(?:alternate|alternative|alt)\b/],
            ["anthology", /\banthology\b/],
            ["bonus", /\bbonus\b/],
            ["boxset", /\bbox\s*set\b/],
            ["clean", /\bclean\b/],
            ["deluxe", /\bdeluxe\b/],
            ["demo", /\bdemos?\b/],
            ["explicit", /\bexplicit\b/],
            ["extended", /\bextended\b/],
            ["instrumental", /\binstrumental\b/],
            ["karaoke", /\bkaraoke\b/],
            ["live", /\blive\b/],
            ["remix", /\bremix(?:ed)?\b/],
            ["remaster", /\bremaster(?:ed)?\b/],
            ["session", /\bsessions?\b/],
            ["take", /\btakes?\b/]
        ];
        var found = [];
        for (var i = 0; i < rules.length; i++) {
            if (rules[i][1].test(text)) found.push(rules[i][0]);
        }
        return found.join("|");
    }

    function baseName(value) {
        return normalized(value).replace(/\.[^\\.]+$/, "").replace(/^\s*[0-9]+\s*[-._ )]+/, "");
    }

    function tokens(value) {
        var words = baseName(value).split(/[^a-z0-9]+/);
        var stop = { "a": true, "an": true, "and": true, "at": true, "for": true,
            "in": true, "of": true, "on": true, "the": true, "to": true };
        var unique = {};
        var result = [];
        for (var i = 0; i < words.length; i++) {
            if (words[i].length >= 3 && !stop[words[i]] && !unique[words[i]]) {
                unique[words[i]] = true;
                result.push(words[i]);
            }
        }
        return result;
    }

    function overlapRatio(left, right) {
        var a = tokens(left);
        var b = tokens(right);
        var found = {};
        var intersection = 0;
        var i;
        if (!a.length && !b.length) return baseName(left) === baseName(right) ? 1 : 0;
        if (!a.length || !b.length) return 0;
        for (i = 0; i < a.length; i++) found[a[i]] = true;
        for (i = 0; i < b.length; i++) if (found[b[i]]) intersection++;
        return intersection / Math.max(a.length, b.length);
    }

    function audioOf(item, key) {
        return item.audio ? item.audio[key] : undefined;
    }

    function eligible(pair) {
        var item1 = pair.item1;
        var item2 = pair.item2;
        if (typeof pair.precise !== "number" || pair.precise < MIN_PRECISE) return "precise_below_gate";
        var ratio = durationRatio(audioOf(item1, "duration"), audioOf(item2, "duration"));
        if (ratio === null) return "duration_unknown";
        if (ratio < MIN_DURATION_RATIO) return "duration_below_gate";

        var name1 = asString(item1.filename);
        var name2 = asString(item2.filename);
        if (!name1 || !name2) return "missing_filename";
        var track1 = trackNumber(name1);
        var track2 = trackNumber(name2);
        if ((track1 !== null || track2 !== null) && track1 !== track2) return "track_context_conflict";

        var format1 = normalized(audioOf(item1, "format"));
        var format2 = normalized(audioOf(item2, "format"));
        if (!format1 || !format2) return "format_unknown";
        if (SAME_FORMAT_ONLY && format1 !== format2) return "format_conflict";

        if (editionProfile(item1.path) !== editionProfile(item2.path)) return "edition_context_conflict";
        if (overlapRatio(name1, name2) < 0.5) return "filename_context_weak";

        var parent1 = parentName(item1.path);
        var parent2 = parentName(item2.path);
        if (!parent1 || !parent2 || overlapRatio(parent1, parent2) < 0.8) return "album_folder_context_conflict";
        return "eligible";
    }

    // Lossless beats lossy; then higher bitrate wins; tie keeps the alphabetically-first path.
    function loser(item1, item2) {
        var lossless1 = !!LOSSLESS[normalized(audioOf(item1, "format"))];
        var lossless2 = !!LOSSLESS[normalized(audioOf(item2, "format"))];
        if (lossless1 !== lossless2) return lossless1 ? item2 : item1;
        var bitrate1 = Number(audioOf(item1, "bitrate"));
        var bitrate2 = Number(audioOf(item2, "bitrate"));
        if (!(bitrate1 > 0) || !(bitrate2 > 0)) return null;
        if (bitrate1 < bitrate2) return item1;
        if (bitrate2 < bitrate1) return item2;
        return normalized(item1.path) > normalized(item2.path) ? item1 : item2;
    }

    function csvQ(value) {
        return '"' + asString(value).replace(/"/g, '""') + '"';
    }

    function markVerified(item) {
        try { results.audio.mark(item, true); } catch (e1) { }
        if (results.audio.ismarked(item)) return true;
        try { item.marked = true; } catch (e2) { }
        return results.audio.ismarked(item);
    }

    function describe(item) {
        return item.path + " [" + asString(audioOf(item, "format")) + " " + asString(audioOf(item, "bitrate")) +
            " " + asString(audioOf(item, "duration")) + "ms]";
    }

    if (typeof results === "undefined" || !results.audio || !results.audio.dups ||
        typeof results.audio.mark !== "function" || typeof results.audio.ismarked !== "function") {
        log("Katana v2 stopped: Audio Results or mark/ismarked API unavailable.");
        return;
    }

    var pairs = results.audio.dups;
    var preMarked = 0;
    var preSeen = {};
    for (var m = 0; m < pairs.length; m++) {
        var pm = pairs[m];
        if (!pm || !pm.item1 || !pm.item2) continue;
        var both = [pm.item1, pm.item2];
        for (var n = 0; n < 2; n++) {
            var k = normalized(both[n].path);
            if (preSeen[k]) continue;
            preSeen[k] = true;
            if (results.audio.ismarked(both[n])) preMarked++;
        }
    }
    if (preMarked > 0) {
        log("WARNING: " + preMarked + " files are already marked (e.g. by The Net) and would be moved too.");
        if (!DRY_RUN) {
            log("Katana v2 stopped: clear all marks first: results.audio.unmark() with no argument removes them all.");
            return;
        }
    }
    var reasons = {};
    var samples = {};
    var formats = {};
    var seenPairs = {};
    var seenLosers = {};
    var unique = 0, marked = 0, markFailed = 0, alreadyLoser = 0;
    var rep = null;
    if (REPORT) {
        try {
            rep = openFile(REPORT, "w");
            rep.write("Verdict;Action;Precise;Marked;Kept;Path1;Bitrate1;Duration1;Path2;Bitrate2;Duration2\r\n");
        } catch (e) { rep = null; log("Report not written: " + e); }
    }
    if (!DRY_RUN && !rep) {
        log("Katana v2 stopped: LIVE mode needs the report as the record of what was moved and where from. Fix REPORT.");
        return;
    }
    var keepers = {};

    function row(verdict, action, pair, lose, keep) {
        if (!rep) return;
        rep.write([verdict, action, pair.precise, csvQ(lose ? lose.path : ""), csvQ(keep ? keep.path : ""),
            csvQ(pair.item1.path), audioOf(pair.item1, "bitrate"), audioOf(pair.item1, "duration"),
            csvQ(pair.item2.path), audioOf(pair.item2, "bitrate"), audioOf(pair.item2, "duration")].join(";") + "\r\n");
    }

    function tally(reason, pair) {
        reasons[reason] = (reasons[reason] || 0) + 1;
        if (!samples[reason]) samples[reason] = [];
        if (samples[reason].length < SAMPLES_PER_REASON && pair && pair.item1 && pair.item2) {
            samples[reason].push("precise=" + pair.precise + " | " + describe(pair.item1) + " <-> " + describe(pair.item2));
        }
    }

    log("Katana v2 " + (DRY_RUN ? "DRY RUN (nothing will be marked)" : "LIVE") + ". Rows in Audio Results: " + pairs.length);

    for (var i = 0; i < pairs.length; i++) {
        var pair = pairs[i];
        if (!pair || !pair.item1 || !pair.item2 || !pair.item1.path || !pair.item2.path) {
            tally("missing_pair_items", null);
            continue;
        }
        var p1 = normalized(pair.item1.path);
        var p2 = normalized(pair.item2.path);
        if (p1 === p2) { tally("same_file", pair); continue; }
        var key = p1 < p2 ? p1 + "|" + p2 : p2 + "|" + p1;
        if (seenPairs[key]) continue;
        seenPairs[key] = true;
        unique++;
        formats[asString(audioOf(pair.item1, "format"))] = true;
        formats[asString(audioOf(pair.item2, "format"))] = true;

        var verdict = eligible(pair);
        if (verdict !== "eligible") { tally(verdict, pair); row(verdict, "held", pair); continue; }
        var lowerQuality = loser(pair.item1, pair.item2);
        if (!lowerQuality) { tally("bitrate_unknown", pair); row("bitrate_unknown", "held", pair); continue; }
        tally("eligible", pair);

        var loserKey = normalized(lowerQuality.path);
        var keeper = lowerQuality === pair.item1 ? pair.item2 : pair.item1;
        keepers[normalized(keeper.path)] = keeper;
        if (seenLosers[loserKey]) { alreadyLoser++; row("eligible", "already_marked", pair, lowerQuality, keeper); continue; }
        seenLosers[loserKey] = true;

        if (DRY_RUN) {
            marked++;
            row("eligible", "would_mark", pair, lowerQuality, keeper);
        } else if (markVerified(lowerQuality)) {
            marked++;
            row("eligible", "marked", pair, lowerQuality, keeper);
        } else {
            log("MARK FAILED: " + lowerQuality.path);
            markFailed++;
            row("eligible", "mark_failed", pair, lowerQuality, keeper);
        }
    }

    log("---- Reasons (unique pairs: " + unique + ") ----");
    for (var r in reasons) {
        if (!reasons.hasOwnProperty(r)) continue;
        log(r + ": " + reasons[r]);
        for (var s = 0; s < samples[r].length; s++) log("    e.g. " + samples[r][s]);
    }
    var keptButMarked = 0;
    for (var kp in keepers) {
        if (!keepers.hasOwnProperty(kp) || seenLosers[kp]) continue;
        if (results.audio.ismarked(keepers[kp])) {
            keptButMarked++;
            log("SAFETY: kept file is marked: " + keepers[kp].path);
        }
    }
    if (keptButMarked) log("SAFETY FAILURE: " + keptButMarked + " kept files are marked. Do NOT move; unmark them first.");
    else log("Safety check passed: no kept file is marked.");
    if (rep) { rep.close(); log("Report: " + REPORT); }
    var formatList = [];
    for (var f in formats) if (formats.hasOwnProperty(f)) formatList.push(f === "" ? "(blank)" : f);
    log("Formats seen: " + formatList.join(", "));
    log("Katana v2 complete. " + (DRY_RUN ? "Would mark: " : "Marked and verified: ") + marked +
        "; loser already counted from another pair: " + alreadyLoser + "; mark failures: " + markFailed + ".");
}());
