import re
import unicodedata
from difflib import SequenceMatcher
from functools import lru_cache

import engines

MARKS = "".join(chr(c) for c in range(0x0900, 0x0E00) if unicodedata.category(chr(c)).startswith("M"))
LETTER = f"[\\w{MARKS}]"
WORD = re.compile(f"{LETTER}+")
SENTENCE_ENDS = ".!?।…"
HIDDEN = {shown: pattern.pattern for pattern, shown in engines.REDACT if "\\" not in shown} | {"[secret]": r"\S+"}
HIDDEN_PIECE = re.compile("|".join(map(re.escape, HIDDEN)))


def words_of(text: str | None) -> list[str]:
    return [w.lower() for w in WORD.findall(text or "")]


@lru_cache(maxsize=50_000)
def skeleton(word: str) -> str:
    if not engines.INDIC.search(word):
        return engines.sound_skeleton(word)
    sounds = [unicodedata.name(ch, "?").split()[-1].lower() for ch in word if unicodedata.category(ch) == "Lo"]
    return engines.sound_skeleton("".join({"ca": "sa", "llla": "zha"}.get(s, s) for s in sounds))


def same_word(a: str, b: str) -> bool:
    short, long = sorted((a.lower(), b.lower()), key=len)
    if short == long or long == short + "s":
        return True
    if bool(engines.INDIC.search(short)) != bool(engines.INDIC.search(long)):
        x, y = sorted((skeleton(a), skeleton(b)), key=len)
        return len(x) >= 2 and (x == y or (len(x) >= 3 and y.startswith(x)))
    if engines.INDIC.search(short):
        stem = short.rstrip(MARKS)
        return len(stem) >= 2 and long.startswith(stem)
    return len(short) >= 4 and len(long) - len(short) <= 5 and long.startswith(short)


def mentions(text: str, name: str) -> bool:
    there = words_of(text)
    return any(same_word(w, t) for w in words_of(name) for t in there)


def as_pattern(quote: str) -> str:
    pieces = re.split(f"({HIDDEN_PIECE.pattern}|\\s+)", quote)
    return "".join(f"({HIDDEN[p]})" if p in HIDDEN else r"\s+" if p.isspace() else re.escape(p) for p in pieces if p)


def find_quote(quote: str, text: str, with_endings: bool = False) -> list[re.Match]:
    for wanted in dict.fromkeys((quote.strip(), quote.strip(engines.PUNCT + " "))):
        if not WORD.search(wanted):
            continue
        before = f"(?<!{LETTER})" if WORD.match(wanted[0]) else ""
        after = f"(?!{LETTER})" if WORD.match(wanted[-1]) else ""
        if with_endings and engines.INDIC.match(wanted[-1]):
            after = f"(?![{MARKS}])"
        found = list(re.finditer(before + as_pattern(wanted) + after, text, re.I))
        if found:
            return found
    return []


def locate(quote: str, text: str) -> list[tuple[int, int]]:
    return [m.span() for m in find_quote(quote, text)]


def merged(spans) -> list[tuple[int, int]]:
    out: list[tuple[int, int]] = []
    for start, end in sorted(map(tuple, spans)):
        if out and start <= out[-1][1]:
            out[-1] = (out[-1][0], max(end, out[-1][1]))
        else:
            out.append((start, end))
    return out


def without(text: str, spans) -> str:
    for start, end in reversed(merged(spans)):
        left, right = text[:start], text[end:]
        kept_left = left.rstrip()
        if not kept_left or kept_left[-1] in SENTENCE_ENDS:
            right = right.lstrip(" \t,;:" + SENTENCE_ENDS)
        kept_right = right.lstrip()
        if kept_right[:1] in SENTENCE_ENDS:
            kept_left = kept_left.rstrip(" ,;:-")
        between = left[len(kept_left):] + right[:len(right) - len(kept_right)]
        gap = "\n" if "\n" in between else " "
        text = kept_left + (gap if kept_left and kept_right and kept_right[0] not in ",;:" + SENTENCE_ENDS else "") + kept_right
    return text


def same_part(text: str, spans, earlier: str) -> list[tuple[int, int]]:
    now, then = ([m.span() for m in re.finditer(r"\S+", t)] for t in (text, earlier))
    going = {i for i, (s, e) in enumerate(now) if any(s < end and start < e for start, end in spans)}
    tokens = [[t[s:e] for s, e in at] for t, at in ((text, now), (earlier, then))]
    out = []
    for kind, i1, i2, j1, j2 in SequenceMatcher(None, *tokens, autojunk=False).get_opcodes():
        if kind == "equal":
            out += [then[j1 + i - i1] for i in range(i1, i2) if i in going]
        elif going & {*range(i1, i2)} or (kind == "insert" and {i1 - 1, i1} & {*range(len(now))} <= going):
            out += then[j1:j2]
    return out


def beginning(text: str, most: int = 40) -> str:
    text = " ".join(text.split())
    if len(text) <= most:
        return text.strip(" .,।")
    return text[:most].rsplit(" ", 1)[0].strip(" .,।") + "…"


def summary_of(text: str) -> str:
    whole = " ".join(text.split())
    start = " ".join(re.split(r"(?<=[.!?।])\s+", whole)[:2])
    if len(start) > 0.8 * len(whole):
        return ""
    return start if len(start) <= 220 else start[:217].rstrip() + "…"


def digits_in(word: str) -> str:
    return "".join(ch for ch in word if ch.isdigit())


def put_right(text: str, wrong: str, right: str) -> str:
    for found in reversed(find_quote(wrong, text, with_endings=True)):
        filled = right
        for piece, own in zip(HIDDEN_PIECE.findall(right), found.groups()):
            filled = filled.replace(piece, own, 1)
        text = text[:found.start()] + filled + text[found.end():]
    return text


def only_difference(wrong: str, right: str) -> tuple[str, str]:
    a, b = wrong.split(), right.split()
    while len(a) > 1 and len(b) > 1 and a[0] == b[0]:
        a, b = a[1:], b[1:]
    while len(a) > 1 and len(b) > 1 and a[-1] == b[-1]:
        a, b = a[:-1], b[:-1]
    return " ".join(a), " ".join(b)
