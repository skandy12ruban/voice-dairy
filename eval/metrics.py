"""Error rates shared by the eval scripts. Kept apart from run_eval.py, which needs Python 3.12 (the api image has 3.11)."""
import re

PUNCT = re.compile(r"[.,!?;:\"'()…“”‘’।॥\-]")


def edits(a, b):
    """Levenshtein distance between two sequences."""
    prev = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        cur = [i]
        for j, y in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x != y)))
        prev = cur
    return prev[-1]


def norm(s):
    return PUNCT.sub(" ", s.lower()).split()


def wer(ref, hyp):
    r = norm(ref)
    return edits(r, norm(hyp)) / max(len(r), 1)


def cer(ref, hyp):
    r = "".join(norm(ref))
    return edits(r, "".join(norm(hyp))) / max(len(r), 1)
