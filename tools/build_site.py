#!/usr/bin/env python3
"""Build the cobsmith GitHub Pages site into an output directory.

    python tools/build_site.py [--out _site] [--fuzz 500] [--gallery 12]

Copies site/ and cobsmith.py (the browser playground runs the real generator
under Pyodide), then writes data/site.json:

  * a gallery of seeds, each generated, structurally checked, compiled with
    GnuCOBOL (cobc) and run, with the program text and its real output,
  * a fuzz run over --fuzz seeds: how many passed the check, compiled and ran,
  * a census of the COBOL verbs those programs contain.

Every number on the site comes from this script, run in CI on each deploy.
If cobc is not on PATH the compile/run fields are left null and the site says
so, rather than claiming a result nobody measured.
"""

import argparse
import collections
import datetime
import json
import os
import platform
import random
import re
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from cobsmith import Cobsmith, check_program  # noqa: E402

VERBS = ["MOVE", "DISPLAY", "ADD", "SUBTRACT", "MULTIPLY", "DIVIDE", "COMPUTE",
         "IF", "EVALUATE", "PERFORM", "STRING", "INSPECT"]
SIZES = [10, 25, 40, 80, 150, 300]


def generate(seed, statements, tables=True):
    """Exactly what `cobsmith.py --seed N --statements S` prints."""
    rng = random.Random(seed)
    gen = Cobsmith(rng, statements, tables=tables)
    pid = f"COBRAND-{seed:08d}-{rng.randint(10, 99)}"
    return pid, gen.generate(pid, seed_info=f"cobsmith seed={seed}")


def cobc_version(cobc):
    if not cobc:
        return None
    out = subprocess.run([cobc, "--version"], capture_output=True, text=True)
    return out.stdout.splitlines()[0].strip() if out.stdout else None


def compile_and_run(cobc, text, work, name, timeout=10):
    src = os.path.join(work, name + ".cbl")
    exe = os.path.join(work, name)
    with open(src, "w") as fh:
        fh.write(text)
    t0 = time.perf_counter()
    c = subprocess.run([cobc, "-x", "-o", exe, src],
                       capture_output=True, text=True, timeout=300)
    compile_ms = round((time.perf_counter() - t0) * 1000)
    diag = "\n".join(l for l in (c.stdout + c.stderr).splitlines()
                     if "_FORTIFY_SOURCE" not in l and l.strip())
    res = {"compiled": c.returncode == 0, "compile_ms": compile_ms,
           "diagnostics": diag[:2000], "ran": None, "exit": None,
           "stdout": None, "run_ms": None, "timeout": False}
    if c.returncode != 0:
        return res
    t0 = time.perf_counter()
    try:
        r = subprocess.run([exe], capture_output=True, text=True,
                           timeout=timeout, cwd=work)
        res.update(exit=r.returncode, ran=r.returncode == 0,
                   stdout=r.stdout[:20000])
    except subprocess.TimeoutExpired:
        res.update(ran=False, timeout=True)
    res["run_ms"] = round((time.perf_counter() - t0) * 1000)
    for p in (src, exe):
        if os.path.exists(p):
            os.remove(p)
    return res


def census(text, counts):
    proc = text[text.find("PROCEDURE DIVISION."):]
    proc = re.sub(r'"[^"]*"', '""', proc)
    for line in proc.splitlines()[1:]:
        s = line.strip()
        if s.startswith("*>") or not s:
            continue
        head = s.split()[0].rstrip(".")
        if head in VERBS:
            counts[head] += 1


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", default="_site")
    ap.add_argument("--fuzz", type=int, default=500,
                    help="seeds to generate, compile and run (default 500)")
    ap.add_argument("--gallery", type=int, default=12,
                    help="programs shown with their output (default 12)")
    args = ap.parse_args()

    out = os.path.abspath(args.out)
    if os.path.exists(out):
        shutil.rmtree(out)
    shutil.copytree(os.path.join(ROOT, "site"), out)
    shutil.copy(os.path.join(ROOT, "cobsmith.py"), os.path.join(out, "cobsmith.py"))
    os.makedirs(os.path.join(out, "data"), exist_ok=True)

    cobc = shutil.which("cobc")
    work = tempfile.mkdtemp(prefix="cobsmith-site-")

    # Gallery: fixed seeds, a spread of sizes, each run for real.
    gallery = []
    for i in range(args.gallery):
        seed = i + 1
        stmts = SIZES[i % len(SIZES)]
        tables = i % 5 != 4
        pid, text = generate(seed, stmts, tables)
        item = {"seed": seed, "statements": stmts, "tables": tables,
                "program_id": pid, "lines": text.count("\n"),
                "check": check_program(text) or "OK", "source": text}
        if cobc:
            item.update(compile_and_run(cobc, text, work, f"g{seed}"))
        gallery.append(item)
        print(f"gallery seed {seed}: {item['check']} "
              f"compiled={item.get('compiled')} ran={item.get('ran')}")

    # Fuzz: the same loop as fuzz_cobc.py, on Linux.
    counts = collections.Counter()
    fz = {"seeds": args.fuzz, "first_seed": 1000, "checked": 0, "compiled": 0,
          "ran": 0, "timeouts": 0, "lines": 0, "failures": [],
          "compile_ms": 0, "run_ms": 0}
    for seed in range(1000, 1000 + args.fuzz):
        rng = random.Random(seed)
        stmts = rng.choice(SIZES)
        tables = rng.random() < 0.85
        pid, text = generate(seed, stmts, tables)
        fz["lines"] += text.count("\n")
        census(text, counts)
        err = check_program(text)
        if err:
            fz["failures"].append({"seed": seed, "stage": "check", "why": err})
            continue
        fz["checked"] += 1
        if not cobc:
            continue
        r = compile_and_run(cobc, text, work, f"f{seed}")
        fz["compile_ms"] += r["compile_ms"]
        fz["run_ms"] += r["run_ms"] or 0
        if not r["compiled"]:
            fz["failures"].append({"seed": seed, "stage": "compile",
                                   "why": r["diagnostics"][:400]})
            continue
        fz["compiled"] += 1
        if r["ran"]:
            fz["ran"] += 1
        else:
            fz["timeouts"] += r["timeout"]
            fz["failures"].append({"seed": seed, "stage": "run",
                                   "why": "timeout" if r["timeout"]
                                   else f"exit {r['exit']}"})
    print(f"fuzz: {fz['checked']}/{args.fuzz} checked, {fz['compiled']} "
          f"compiled, {fz['ran']} ran")
    shutil.rmtree(work, ignore_errors=True)

    sha = os.environ.get("GITHUB_SHA")
    if not sha:
        try:
            sha = subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT,
                                 capture_output=True, text=True).stdout.strip()
        except OSError:
            sha = None
    site = {
        "built": datetime.datetime.now(datetime.timezone.utc)
                 .strftime("%Y-%m-%d %H:%M UTC"),
        "commit": sha or None,
        "repo": os.environ.get("GITHUB_REPOSITORY", "cobolverse/cobsmith"),
        "cobc": cobc_version(cobc),
        "python": platform.python_version(),
        "platform": f"{platform.system()} {platform.machine()}",
        "fuzz": fz,
        "census": {v: counts[v] for v in VERBS},
        "gallery": gallery,
    }
    with open(os.path.join(out, "data", "site.json"), "w") as fh:
        json.dump(site, fh, separators=(",", ":"))
    open(os.path.join(out, ".nojekyll"), "w").close()
    print(f"wrote {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
