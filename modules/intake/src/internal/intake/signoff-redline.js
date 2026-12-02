// ── Word-level redline diff (sign-off AI-assisted editing) ───────────
//
// Pure, dependency-free. When the reviewer asks the AI to change the draft,
// the AI returns a full revised document; we diff the current text against it
// at word granularity and present the differences as accept/reject redline
// segments — so the human stays in control of every AI change.

/** Split into word + whitespace tokens, preserving the whitespace so a
 *  reconstructed string is byte-identical to the input. */
function tokenize(s) {
  return String(s == null ? "" : s).split(/(\s+)/).filter((t) => t !== "");
}

/**
 * Word-level diff via LCS. Returns ordered ops: {type:"equal"|"del"|"ins", text}.
 * "del" = present in `a` (the current draft) but not the revision; "ins" = new
 * in `b` (the AI revision).
 */
export function diffWordsOps(aStr, bStr) {
  const a = tokenize(aStr);
  const b = tokenize(bStr);
  const n = a.length;
  const m = b.length;
  // LCS length table (row-major). Guard very large inputs to stay responsive.
  if (n * m > 4_000_000) {
    // Fallback: treat as a wholesale replacement rather than hang.
    const ops = [];
    if (aStr) ops.push({ type: "del", text: aStr });
    if (bStr) ops.push({ type: "ins", text: bStr });
    return ops;
  }
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push({ type: "equal", text: a[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ type: "del", text: a[i] }); i++; }
    else { ops.push({ type: "ins", text: b[j] }); j++; }
  }
  while (i < n) ops.push({ type: "del", text: a[i++] });
  while (j < m) ops.push({ type: "ins", text: b[j++] });
  return ops;
}

/**
 * Collapse ops into render segments: runs of unchanged text ("equal") and
 * "change" segments (a contiguous del/ins run) each with a stable id, the
 * original text (`before`) and the proposed text (`after`).
 */
export function toSegments(ops) {
  const segs = [];
  let id = 0;
  let i = 0;
  while (i < ops.length) {
    if (ops[i].type === "equal") {
      let text = "";
      while (i < ops.length && ops[i].type === "equal") { text += ops[i].text; i++; }
      segs.push({ type: "equal", text });
    } else {
      let before = "";
      let after = "";
      while (i < ops.length && ops[i].type !== "equal") {
        if (ops[i].type === "del") before += ops[i].text;
        else after += ops[i].text;
        i++;
      }
      segs.push({ type: "change", id: id++, before, after });
    }
  }
  return segs;
}

/** Current text vs AI revision → accept/reject segments. */
export function diffToSegments(current, revised) {
  return toSegments(diffWordsOps(current, revised));
}

/**
 * Reconstruct the document text given which change-ids are accepted. Accepted
 * change → the AI's `after`; rejected (default) → the original `before`.
 * `accepted` is a map/record of { [id]: true }.
 */
export function applySegments(segments, accepted) {
  const acc = accepted || {};
  return (segments || [])
    .map((s) => (s.type === "equal" ? s.text : (acc[s.id] ? s.after : s.before)))
    .join("");
}

/** Count of change segments (for the UI summary). */
export function changeCount(segments) {
  return (segments || []).filter((s) => s.type === "change").length;
}

/** Apply one before→after suggestion at its first occurrence. Pure. */
export function applySuggestion(text, before, after) {
  const t = String(text == null ? "" : text);
  const b = String(before == null ? "" : before);
  if (!b) return { text: t, applied: false };
  const i = t.indexOf(b);
  if (i < 0) return { text: t, applied: false };
  return { text: t.slice(0, i) + String(after == null ? "" : after) + t.slice(i + b.length), applied: true };
}

/**
 * Apply the accepted suggestions (in order), each at its first occurrence.
 * `suggestions` is [{ before, after, accepted }]. Returns the new text + how
 * many applied + the ids that could not be located.
 */
export function applyAcceptedSuggestions(text, suggestions) {
  let t = String(text == null ? "" : text);
  let applied = 0;
  const missed = [];
  for (const s of suggestions || []) {
    if (!s || !s.accepted) continue;
    const r = applySuggestion(t, s.before, s.after);
    if (r.applied) { t = r.text; applied++; }
    else missed.push(s.id);
  }
  return { text: t, applied, missed };
}
