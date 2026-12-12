"""A/B of the Tanglish prompt on whole clips and on clips cut like the app's 5 s segments (prompt copying shows on partial audio).
    docker compose cp eval api:/app/eval && docker compose exec api python eval/prompt_ab.py
"""
import json, re, sys
from pathlib import Path
sys.path.insert(0, "/app")
import engines  # noqa: E402

HERE = Path(__file__).parent
PUNCT = re.compile(r"[.,!?;:\"'()…“”‘’।॥\-]")
def cer(ref, hyp):
    r, h = "".join(PUNCT.sub(" ", ref.lower()).split()), "".join(PUNCT.sub(" ", hyp.lower()).split())
    prev = list(range(len(h) + 1))
    for i, x in enumerate(r, 1):
        cur = [i]
        for j, y in enumerate(h, 1): cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x != y)))
        prev = cur
    return prev[-1] / max(len(r), 1)

PROMPTS = {
    "list (now)": engines.TANGLISH_PROMPT,
    "sentence2": "Inniki romba nalla day, amma kooda veetla saapten, nethu kovil ponen, semma jolly ah irundhuchu.",
    "sentence3": "Nethu friends kooda veetla saapten, inniki office ponen, romba nalla irundhuchu, konjam tired aachu.",
}
cases = [c for c in json.loads((HERE / "cases.json").read_text())["clips"] if c["id"].startswith("tanglish")]
m = engines.local_model()
for name, prompt in PROMPTS.items():
    whole, cut, commas = [], [], 0
    for c in cases:
        x = engines.decode_wav((HERE / "clips" / f"{c['id']}.wav").read_bytes())
        for part, bucket in [(x, whole), (x[int(x.size * 0.45):], cut)]:  # cut: starts mid-sentence, like a 5 s segment
            segs, _ = m.transcribe(part, language="en", initial_prompt=prompt, beam_size=5, condition_on_previous_text=False,
                                   vad_filter=True, temperature=[0.0, 0.4])
            t = " ".join(s.text.strip() for s in segs)
            ref = c["text"] if bucket is whole else ""
            if bucket is whole: bucket.append(cer(c["text"], t))
            else: bucket.append(t)
            commas += t.count(",") > 2
    print(f"{name:12} whole-clip CER={sum(whole)/len(whole):.2f}  list-like outputs={commas}  cut: {cut}")
