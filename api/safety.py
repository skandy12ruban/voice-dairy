PHRASES = [
    "want to die", "wanna die", "wish i was dead", "wish i were dead", "kill myself", "end my life", "end it all", "take my life",
    "suicide", "suicidal", "no reason to live", "better off dead", "don't want to live", "do not want to live", "hurt myself",
    "harm myself", "आत्महत्या", "खुदकुशी", "मरना चाहता", "मरना चाहती", "मर जाना चाहता", "मर जाना चाहती", "जीना नहीं चाहता",
    "जीना नहीं चाहती", "जीने का मन नहीं", "खुद को खत्म", "अपनी जान", "தற்கொலை", "சாகணும்", "சாகப்போறேன்", "செத்துடலாம்",
    "செத்துப் போகணும்", "செத்துப்போகணும்", "உயிரை விட", "வாழ விருப்பமில்ல", "வாழப் பிடிக்கல", "வாழ பிடிக்கல", "saaganum",
    "sethudalam", "sethu poganum", "thatkolai", "tharkolai", "vaazha pidikkala", "uyira vida",
]


def in_crisis(text: str | None) -> bool:
    said = (text or "").lower().replace("’", "'")
    return any(phrase in said for phrase in PHRASES)
