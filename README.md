# cobsmith — random COBOL program generator

**Website and playground: <https://cobolverse.github.io/cobsmith/>** (generate a program from any seed in the browser,
and read a gallery of programs with their real GnuCOBOL output).

A csmith-style generator, but for COBOL instead of C.
Pointed at a seed, it emits a complete, deterministic, fixed-format
COBOL program (DATA + PROCEDURE DIVISION) that compiles with
[GnuCOBOL](https://gnucobol.sourceforge.io/) and runs to termination.

**Why COBOL?** It is the canonical "random program" victim of the
banking mainframe, and its grammar is nothing like C: statements are
English-like verbs, sentences must be explicitly terminated, scope
terminators (END-IF, END-PERFORM) must match, and fixed-format rules
(area A/B columns, 72-column limit) punish sloppy generators. Every
one of those is a great stress test — and a real compiler (GnuCOBOL)
is available to verify the output.
**Second choice:** Fortran — the other mainframe-era language, verb
statements and decades-old standard; a good cross-check for the same
ideas (it would need a very different front end though).

## Usage

```
python cobsmith.py --seed 42 --statements 60            # print to stdout
python cobsmith.py --seed 42 --statements 60 --outdir demo_out
python cobsmith.py --seed 42 --statements 60 --check    # structural self-check
```

- `--seed N` — reproducible output (same seed ⇒ same program).
- `--statements N` — target statement budget (bigger ⇒ bigger program).
- `--check` — runs the built-in structural validator and reports OK/errors.

As a library:

```python
import random
from cobsmith import Cobsmith
rng = random.Random(42)
gen = Cobsmith(rng, statements=60, tables=True)
text = gen.generate("COBRAND-00000042-91", "seed=42")
```

## What it generates

- WORKING-STORAGE: numeric (`9(5)`, `S999V99`, COMP-3…), alphanumeric
  (`X(n)`), and `OCCURS` tables with subscripts; all initialized.
- PROCEDURE: `MOVE`, `DISPLAY`, `ADD/SUBTRACT/MULTIPLY/DIVIDE`,
  `COMPUTE` with arithmetic expressions, `IF/ELSE`, `EVALUATE/WHEN`,
  `PERFORM UNTIL`, `PERFORM VARYING`, `PERFORM paragraph` (forward-only
  graph, so no cycles), `STRING … END-STRING`, `INSPECT … TALLYING`,
  `STOP RUN`.
- Guaranteed termination: loop counters and subscripts are read-only
  (never a target of random statements) and every loop increments its
  own counter; `DIVIDE` never divides by zero.
- Fixed format, 72 columns max, with statement continuation wrapping.

## Verification (fuzz_cobc.py)

`fuzz_cobc.py <count> <start-seed>` generates → structurally checks →
compiles with GnuCOBOL → runs each program with a timeout.

Result at time of writing: **2000/2000 structural checks pass;
310/310 programs compile with GnuCOBOL 3.1.2 and run to exit 0.**

## Compiler quirks discovered the hard way (all handled)

1. `01 X 9(5)` is invalid — the `PIC` keyword is required.
2. GnuCOBOL requires the conventional `PARA-NAME.` (period after a
   paragraph name) when it follows statements.
3. A sentence must be terminated before a paragraph name: a paragraph
   ending in a scope terminator (`END-IF` etc.) needs an explicit
   period (`ensure_period()`).
4. `MULTIPLY a BY <literal>` is illegal without `GIVING` — the
   in-place multiplier must be a numeric name.
5. Alphanumeric table items cannot appear in numeric contexts (and
   vice versa) — the generator tracks item kinds.

## Website (site/, tools/build_site.py)

The GitHub Pages site is built by `.github/workflows/pages.yml` on every push to
`main`. `tools/build_site.py` copies `site/` and `cobsmith.py` (the playground runs
the real generator in the browser under Pyodide), then generates, checks, compiles
and runs a gallery and a 500-seed fuzz run with GnuCOBOL, and writes the results to
`data/site.json`. Every number on the site comes from that run.

```
python tools/build_site.py --out _site --fuzz 200   # needs cobc on PATH for compile/run numbers
python -m http.server -d _site 8000
```

Pages must be set to deploy from **GitHub Actions** (Settings → Pages → Source).
