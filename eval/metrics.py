"""Error rates and the HTTP call shared by the eval scripts. Kept apart from run_eval.py, which needs Python 3.12 (the api
image has 3.11)."""
import json
import re
import time
import urllib.request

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


def post(base, path, body, timeout=90):
    req = urllib.request.Request(base + path, json.dumps(body).encode(), {"Content-Type": "application/json", "X-Diary-Mode": "standard"})
    t = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r), time.monotonic() - t, None
    except Exception as e:  # HTTP 4xx/5xx, timeout: the app would fall back; counted as a failure here
        return None, time.monotonic() - t, f"{type(e).__name__}: {getattr(e, 'code', '')}".strip(": ")
