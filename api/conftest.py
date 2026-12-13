import pytest

import engines


@pytest.fixture(autouse=True)
def gemini_is_not_resting(monkeypatch):
    monkeypatch.setattr(engines, "gemini_rest_until", 0.0)
    monkeypatch.setattr(engines, "gemini_rest_status", None)
    for k in ("BEDROCK_API_KEY", "BEDROCK_REGION", "BEDROCK_MODEL"):  # the container's real key would answer instead of the fakes
        monkeypatch.delenv(k, raising=False)
