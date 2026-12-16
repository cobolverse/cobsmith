// cobsmith's site. The playground runs the real cobsmith.py under Pyodide;
// everything else is read from data/site.json, written by tools/build_site.py in CI.

const PYODIDE = "https://cdn.jsdelivr.net/npm/pyodide@314.0.8/";
const $ = (id) => document.getElementById(id);
const fmt = (n) => Number(n).toLocaleString("en-US");
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let site = null;
let current = null; // { program_id, source, check, seed, statements, tables }

// ------------------------------------------------------------ highlighting
const KW = new Set(("IDENTIFICATION DIVISION PROGRAM-ID AUTHOR DATA WORKING-STORAGE SECTION PROCEDURE PIC PICTURE VALUE " +
  "OCCURS TIMES COMP-3 COMP USAGE MOVE TO DISPLAY ADD SUBTRACT FROM MULTIPLY BY DIVIDE INTO GIVING REMAINDER ROUNDED " +
  "COMPUTE IF ELSE END-IF EVALUATE WHEN OTHER END-EVALUATE PERFORM UNTIL VARYING END-PERFORM STRING DELIMITED SIZE " +
  "END-STRING INSPECT TALLYING FOR ALL LEADING CHARACTERS STOP RUN AND OR NOT IS GREATER LESS THAN EQUAL ZERO ZEROS " +
  "ZEROES SPACE SPACES THEN TRUE ALSO ON WITH POINTER EXIT").split(" "));

function highlightLine(line, inProc) {
  // Comments: *> anywhere, or an indicator '*' in column 7.
  let code = line, comment = "";
  const ci = findComment(line);
  if (ci >= 0) { code = line.slice(0, ci); comment = line.slice(ci); }
  let out = "";
  const re = /("[^"]*"?)|([+-]?\d+(?:\.\d+)?)(?![A-Za-z0-9-])|([A-Za-z][A-Za-z0-9-]*)|(\s+)|(.)/g;
  let m;
  const isAreaA = inProc && /^ {7}\S/.test(line) && !/^ {12}/.test(line);
  while ((m = re.exec(code))) {
    if (m[1]) out += `<span class="tok-str">${esc(m[1])}</span>`;
    else if (m[2]) out += `<span class="tok-num">${esc(m[2])}</span>`;
    else if (m[3]) {
      const w = m[3].toUpperCase();
      if (w === "DIVISION" || w === "SECTION") out += `<span class="tok-div">${esc(m[3])}</span>`;
      else if (KW.has(w)) out += `<span class="tok-kw">${esc(m[3])}</span>`;
      else if (isAreaA && m.index < 12) out += `<span class="tok-para">${esc(m[3])}</span>`;
      else out += `<span class="tok-id">${esc(m[3])}</span>`;
    } else out += esc(m[0]);
  }
  if (comment) out += `<span class="tok-com">${esc(comment)}</span>`;
  return out;
}

function findComment(line) {
  if (line.length > 6 && line[6] === "*") return 6;
  let q = false;
  for (let i = 0; i < line.length - 1; i++) {
    if (line[i] === '"') q = !q;
    else if (!q && line[i] === "*" && line[i + 1] === ">") return i;
  }
  return -1;
}

function highlight(src) {
  let inProc = false;
  return src.replace(/\n$/, "").split("\n").map((l) => {
    if (/^\s*PROCEDURE DIVISION\./.test(l)) { inProc = true; return highlightLine(l, false); }
    return highlightLine(l, inProc);
  }).join("\n");
}

function ruler() {
  let s = "";
  for (let i = 1; i <= 80; i++) s += i % 10 === 0 ? String(i / 10) : i % 5 === 0 ? "+" : "-";
  return s;
}

// ------------------------------------------------------------ the viewer
function show(prog, galleryItem) {
  current = prog;
  $("file").textContent = prog.program_id + ".cbl";
  const ok = prog.check === "OK";
  const b = $("check-badge");
  b.textContent = ok ? "self-check OK" : "self-check: " + prog.check;
  b.className = "badge " + (ok ? "ok" : "bad");
  const lines = prog.source.split("\n").length - 1;
  const widest = Math.max(...prog.source.split("\n").map((l) => l.length));
  $("meta").textContent = `${fmt(lines)} lines · widest ${widest} cols`;
  $("code").innerHTML = highlight(prog.source);
  $("code").scrollTop = 0;
  $("cmd").textContent = `python cobsmith.py --seed ${prog.seed} --statements ${prog.statements}` +
    (prog.tables ? "" : " --no-tables") + " --check";
  drawPunch(prog);

  const run = $("run");
  if (galleryItem && galleryItem.compiled != null) {
    run.hidden = false;
    let meta = galleryItem.compiled ? `${galleryItem.cobc_label} · compiled in ${fmt(galleryItem.compile_ms)} ms` : "did not compile";
    if (galleryItem.ran != null) meta += galleryItem.timeout ? " · timed out" : ` · exit ${galleryItem.exit} · ran in ${fmt(galleryItem.run_ms)} ms`;
    $("run-meta").textContent = meta;
    $("run-out").textContent = galleryItem.compiled ? (galleryItem.stdout || "(no output)") : galleryItem.diagnostics;
  } else run.hidden = true;
}

function galleryMatch(seed, statements, tables) {
  return site?.gallery.find((g) => g.seed === seed && g.statements === statements && g.tables === tables);
}

// ------------------------------------------------------------ Pyodide
let pyReady = null;
function loadPy() {
  if (pyReady) return pyReady;
  pyReady = (async () => {
    const { loadPyodide } = await import(PYODIDE + "pyodide.mjs");
    const py = await loadPyodide({ indexURL: PYODIDE });
    const [gen, play] = await Promise.all([fetch("cobsmith.py").then((r) => r.text()), fetch("playground.py").then((r) => r.text())]);
    py.FS.writeFile("/home/pyodide/cobsmith.py", gen);
    py.runPython(play);
    return py.globals.get("play");
  })();
  pyReady.catch(() => { pyReady = null; });
  return pyReady;
}

async function generate() {
  const seed = Math.max(0, Math.min(2147483647, parseInt($("seed").value, 10) || 0));
  const statements = parseInt($("stmts").value, 10);
  const tables = $("tables").checked;
  $("seed").value = seed;
  history.replaceState(null, "", `#seed=${seed}&statements=${statements}${tables ? "" : "&tables=0"}`);
  const g = galleryMatch(seed, statements, tables);
  if (g) { show({ ...g }, g); return; }
  const go = $("go");
  go.disabled = true;
  const wasEmpty = !current;
  const t = setTimeout(() => { go.textContent = "Loading Python…"; }, 150);
  if (wasEmpty) $("code").innerHTML = '<span class="loading">Loading Python (about 6 MB, once)…</span>';
  try {
    const play = await loadPy();
    const r = play(seed, statements, tables).toJs({ dict_converter: Object.fromEntries });
    show({ ...r, seed, statements, tables }, null);
  } catch (e) {
    $("code").innerHTML = `<span class="loading">Couldn't load Pyodide (${esc(String(e.message || e))}). ` +
      `Pick a gallery seed below, or run <code>python cobsmith.py --seed ${seed}</code> locally.</span>`;
  } finally {
    clearTimeout(t);
    go.textContent = "Generate";
    go.disabled = false;
  }
}

// ------------------------------------------------------------ punched card
// IBM 029 Hollerith code: rows 12, 11, 0, 1..9.
function holes(ch) {
  const c = ch.toUpperCase();
  if (c >= "0" && c <= "9") return [c === "0" ? 2 : +c + 2];
  if (c >= "A" && c <= "I") return [0, c.charCodeAt(0) - 64 + 2];
  if (c >= "J" && c <= "R") return [1, c.charCodeAt(0) - 73 + 2];
  if (c >= "S" && c <= "Z") return [2, c.charCodeAt(0) - 81 + 2];
  const sp = { ".": [0, 5, 10], "-": [1], "(": [0, 7, 10], ")": [1, 7, 10], '"': [9, 10], "*": [1, 6, 10], ">": [2, 8, 10],
    "=": [8, 10], "+": [0, 8, 10], "/": [2, 3], ",": [2, 5, 10], "&": [0], "<": [0, 6, 10], ":": [4, 10] };
  return sp[c] || [];
}

function drawPunch(prog) {
  const lines = prog.source.split("\n");
  const line = (lines.find((l) => l.includes("PROGRAM-ID")) || lines[0]).padEnd(80).slice(0, 80);
  const W = 80 * 7 + 8, H = 12 * 14 + 6;
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="A punched card of: ${esc(line.trim())}">`;
  const labels = ["", "", "0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
  for (let col = 0; col < 80; col++) {
    const hs = new Set(holes(line[col]));
    for (let row = 0; row < 12; row++) {
      const x = 4 + col * 7, y = 3 + row * 14;
      if (hs.has(row)) svg += `<rect x="${x}" y="${y}" width="4.5" height="9" rx="0.6" fill="#1a1408"/>`;
      else if (labels[row]) svg += `<text x="${x + 2.2}" y="${y + 8}" font-size="6.2" text-anchor="middle" fill="#9a8556">${labels[row]}</text>`;
    }
  }
  svg += "</svg>";
  $("punch").innerHTML = `<div class="hdr">${esc(line.trimEnd())}</div>${svg}` +
    `<div class="cap"><span>cobsmith seed=${prog.seed}</span><span>${fmt(lines.length - 1)} cards</span></div>`;
}

// ------------------------------------------------------------ data sections
function verbsOf(src) {
  const counts = {};
  const proc = src.slice(src.indexOf("PROCEDURE DIVISION."));
  for (const l of proc.split("\n").slice(1)) {
    const w = l.trim().split(/\s+/)[0]?.replace(/\.$/, "");
    if (/^(MOVE|DISPLAY|ADD|SUBTRACT|MULTIPLY|DIVIDE|COMPUTE|IF|EVALUATE|PERFORM|STRING|INSPECT)$/.test(w)) counts[w] = (counts[w] || 0) + 1;
  }
  return counts;
}

function renderGallery() {
  const verbs = Object.keys(site.census);
  $("cards").innerHTML = site.gallery.map((g, i) => {
    const v = verbsOf(g.source);
    const max = Math.max(1, ...Object.values(v));
    const status = g.compiled == null ? `<span class="pill">not compiled</span>`
      : !g.compiled ? `<span class="pill bad">compile failed</span>`
      : g.ran ? `<span class="pill ok">ran · exit 0</span>` : `<span class="pill bad">${g.timeout ? "timeout" : "exit " + g.exit}</span>`;
    const outLines = g.stdout ? g.stdout.split("\n").filter(Boolean).length : 0;
    return `<button class="card" data-i="${i}" type="button">
      <span class="pid">seed ${g.seed}</span>
      <span class="row"><span class="pill">${fmt(g.lines)} lines</span><span class="pill">${g.statements} stmts</span>${g.tables ? "" : '<span class="pill">no tables</span>'}${status}</span>
      <span class="spark" title="Statements by verb: ${verbs.map((k) => `${k} ${v[k] || 0}`).join(", ")}">${verbs.map((k) => `<i style="height:${((v[k] || 0) / max) * 100}%"></i>`).join("")}</span>
      <span class="first">${esc(g.program_id)} · ${fmt(outLines)} line${outLines === 1 ? "" : "s"} of output</span>
    </button>`;
  }).join("");
  $("cards").addEventListener("click", (e) => {
    const c = e.target.closest(".card");
    if (!c) return;
    const g = site.gallery[+c.dataset.i];
    $("seed").value = g.seed; $("stmts").value = g.statements; $("stmts-val").textContent = g.statements; $("tables").checked = g.tables;
    history.replaceState(null, "", `#seed=${g.seed}&statements=${g.statements}${g.tables ? "" : "&tables=0"}`);
    show({ ...g }, g);
    $("play").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  });
}

function renderStats() {
  const fz = site.fuzz;
  const cobc = site.cobc ? site.cobc.replace(/^cobc \(GnuCOBOL\) /, "GnuCOBOL ") : null;
  site.gallery.forEach((g) => { g.cobc_label = cobc || "cobc"; });
  if (cobc) {
    $("st-ran").textContent = `${fmt(fz.ran)}/${fmt(fz.seeds)}`;
    $("st-cobc").textContent = cobc.replace(/^GnuCOBOL /, "");
    $("st-cobc").nextElementSibling.textContent = "GnuCOBOL version, the reference compiler in CI";
    document.querySelectorAll(".cobc-name").forEach((e) => { e.textContent = cobc; });
  } else {
    $("st-ran").textContent = "n/a";
    $("st-ran-l").textContent = "no cobc in this build, so nothing was compiled";
    $("st-cobc").textContent = "none";
  }
  $("st-lines").textContent = fmt(fz.lines);
  $("st-check").textContent = `${fmt(fz.checked)}/${fmt(fz.seeds)}`;
  document.querySelectorAll(".fz-n").forEach((e) => { e.textContent = fmt(fz.seeds); });

  const steps = [["Generated", fz.seeds], ["Passed the structural check", fz.checked]];
  if (cobc) steps.push(["Compiled with " + cobc, fz.compiled], ["Ran to exit 0 within 10 s", fz.ran]);
  $("funnel").innerHTML = steps.map(([l, n]) =>
    `<div class="step"><div class="lab"><span>${esc(l)}</span><b>${fmt(n)}</b></div><div class="bar"><i data-w="${(n / fz.seeds) * 100}"></i></div></div>`).join("") +
    `<p class="sub">Seeds ${fmt(fz.first_seed)} to ${fmt(fz.first_seed + fz.seeds - 1)}, sizes chosen like <code>fuzz_cobc.py</code>.` +
    (cobc ? ` Compiling took ${fmt(Math.round(fz.compile_ms / 1000))} s in total, running ${fmt(Math.round(fz.run_ms / 1000))} s.` : "") + `</p>`;

  const max = Math.max(1, ...Object.values(site.census));
  $("census").innerHTML = Object.entries(site.census).sort((a, b) => b[1] - a[1]).map(([k, n]) =>
    `<div class="crow"><span>${k}</span><div class="bar"><i data-w="${(n / max) * 100}"></i></div><span class="c">${fmt(n)}</span></div>`).join("");

  if (fz.failures.length) {
    $("failures").innerHTML = `<details open><summary>${fmt(fz.failures.length)} seed(s) failed. Each is a bug, in cobsmith or in the compiler.</summary>` +
      fz.failures.slice(0, 50).map((f) => `<pre>seed ${f.seed} (${esc(f.stage)}): ${esc(f.why)}</pre>`).join("") + `</details>`;
  }

  const io = new IntersectionObserver((es) => es.forEach((e) => {
    if (e.isIntersecting) { e.target.querySelectorAll("i[data-w]").forEach((i) => { i.style.width = i.dataset.w + "%"; }); io.unobserve(e.target); }
  }), { threshold: 0.2 });
  io.observe($("verified"));

  const short = site.commit ? site.commit.slice(0, 7) : null;
  $("built").innerHTML = `built ${esc(site.built)}` + (short ? ` from <a href="https://github.com/${esc(site.repo)}/commit/${esc(site.commit)}">${short}</a>` : "") +
    ` · Python ${esc(site.python)}` + (cobc ? ` · ${esc(cobc)}` : "");
  $("gh-link").href = `https://github.com/${site.repo}`;
}

// ------------------------------------------------------------ wiring
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (!p.has("seed")) return false;
  $("seed").value = parseInt(p.get("seed"), 10) || 0;
  if (p.has("statements")) { $("stmts").value = p.get("statements"); $("stmts-val").textContent = $("stmts").value; }
  $("tables").checked = p.get("tables") !== "0";
  return true;
}

function copy(text, btn) {
  navigator.clipboard?.writeText(text).then(() => {
    const t = btn.textContent; btn.textContent = "Copied"; setTimeout(() => { btn.textContent = t; }, 1200);
  });
}

$("ruler").textContent = ruler();
$("ruler").classList.add("on");
$("stmts").addEventListener("input", () => { $("stmts-val").textContent = $("stmts").value; });
$("controls").addEventListener("submit", (e) => { e.preventDefault(); generate(); });
$("dice").addEventListener("click", () => { $("seed").value = Math.floor(Math.random() * 1e6); generate(); });
$("cols").addEventListener("change", () => { $("code").classList.toggle("cols", $("cols").checked); $("ruler").classList.toggle("on", $("cols").checked); });
$("copy-cmd").addEventListener("click", (e) => copy($("cmd").textContent, e.target));
$("copy-src").addEventListener("click", (e) => current && copy(current.source, e.target));
$("dl-src").addEventListener("click", () => {
  if (!current) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([current.source], { type: "text/plain" }));
  a.download = current.program_id + ".cbl";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$("code").addEventListener("scroll", () => { $("ruler").scrollLeft = $("code").scrollLeft; });

(async () => {
  try {
    site = await fetch("data/site.json").then((r) => r.json());
    renderStats();
    renderGallery();
  } catch (e) {
    $("cards").textContent = "data/site.json is missing: build the site with tools/build_site.py.";
  }
  const fromHash = readHash();
  if (!fromHash && site?.gallery.length) {
    const g = site.gallery.find((x) => x.statements >= 40) || site.gallery[0];
    $("seed").value = g.seed; $("stmts").value = g.statements; $("stmts-val").textContent = g.statements; $("tables").checked = g.tables;
    show({ ...g }, g);
  } else generate();
})();
