"""Repeats /api/fix-script's Gemini call on transcripts with misspelt Tamil/Hindi words, to count wrong swaps (translations).
    docker compose cp eval api:/app/eval && docker compose exec api python eval/scriptfix_ab.py [N]
"""
import sys
sys.path.insert(0, "/app")
import engines  # noqa: E402
import privacy  # noqa: E402

privacy._standard.set(True)

CASES = [  # (language, Whisper's text, words that must stay, words that should become English)
    ("ta", "நேர்த்து பெரன் கார்த்திக் வீட்டுக்கு வந்தான் மிகவும் சந்தோஷமா இருந்துவிட்டு.", {"பெரன்", "நேர்த்து"}, set()),
    ("ta", "இன்னைக்கு ஆபீஸ்ல மீட்டிங் இருந்துச்சு, டாக்டர் சுகர் ரிப்போர்ட் நார்மல்னு சொன்னாரு.", set(), {"மீட்டிங்", "டாக்டர்"}),
    ("ta", "பாட்டி கூட கோவில் போனோம், பிரசாதம் சாப்பிட்டோம்.", {"பாட்டி", "பிரசாதம்"}, set()),
    ("hi", "आज मेरी पोती ने मुझे वीडियो कॉल करना सिखाया, बहुत अच्छा लगा।", {"पोती"}, {"वीडियो"}),
]
n = int(sys.argv[1]) if len(sys.argv) > 1 else 5
bad = missed = 0
for _ in range(n):
    for lang, text, keep, swap in CASES:
        out = engines.english_in_latin({"text": text, "detectedLanguage": lang, "words": []})["text"]
        wrong = sum(k not in out for k in keep)
        bad += wrong; missed += sum(s in out for s in swap)
        if wrong: print("WRONG SWAP:", out)
print(f"runs={n} wrong swaps={bad} missed English words={missed}")
