"""A/B of the Tanglish prompt on whole clips and on clips cut like the app's 5 s segments (prompt copying shows on partial audio).
    docker compose cp eval api:/app/eval && docker compose exec api python eval/prompt_ab.py
"""
import json, sys
from pathlib import Path

HERE = Path(__file__).parent
sys.path[:0] = ["/app", str(HERE)]
import engines  # noqa: E402
from metrics import cer  # noqa: E402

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
        for part, is_cut in [(x, False), (x[int(x.size * 0.45):], True)]:  # cut: starts mid-sentence, like a 5 s segment
            segs, _ = m.transcribe(part, language="en", initial_prompt=prompt, beam_size=5, condition_on_previous_text=False,
                                   vad_filter=True, temperature=[0.0, 0.4])
            t = " ".join(s.text.strip() for s in segs)
            cut.append(t) if is_cut else whole.append(cer(c["text"], t))
            commas += t.count(",") > 2
    print(f"{name:12} whole-clip CER={sum(whole)/len(whole):.2f}  list-like outputs={commas}  cut: {cut}")
