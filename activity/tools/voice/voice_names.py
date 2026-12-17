"""Mesmo slug de activity/src/voiceNames.ts: sem acento, minúsculo, só letras e números."""
import re
import unicodedata


def slug(name: str) -> str:
    text = unicodedata.normalize("NFD", name)
    text = "".join(c for c in text if unicodedata.category(c) != "Mn").lower()
    return re.sub(r"[^a-z0-9]+", "", text)
