# Runs in the browser under Pyodide, next to the real cobsmith.py.
# play() returns what `cobsmith.py --seed N --statements S --check` would.
import random
import sys

sys.path.insert(0, "/home/pyodide")
from cobsmith import Cobsmith, check_program  # noqa: E402


def play(seed, statements, tables):
    seed, statements = int(seed), int(statements)
    rng = random.Random(seed)
    gen = Cobsmith(rng, statements, tables=bool(tables))
    pid = f"COBRAND-{seed:08d}-{rng.randint(10, 99)}"
    text = gen.generate(pid, seed_info=f"cobsmith seed={seed}")
    return {"program_id": pid, "source": text,
            "check": check_program(text) or "OK"}
