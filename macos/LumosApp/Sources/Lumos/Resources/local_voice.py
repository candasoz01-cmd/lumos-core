"""Offline-only speech worker. Audio and transcript never leave this process/Mac."""
import json
import os
import re
import sys

# Set before importing the model library: missing weights must never download.
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"


def suggest_question(text):
    """Suggest a single explicit independent question, without rewriting it.

    Unclear/dependent speech requires local selection, never an inferred premise.
    Numbers and operations are preserved verbatim from the recognized text.
    """
    number = r"(?:\d+(?:[.,]\d+)?|(?:eksi )?(?:sıfır|bir|iki|üç|dört|beş|altı|yedi|sekiz|dokuz|on|yirmi|otuz|kırk|elli|altmış|yetmiş|seksen|doksan|yüz|bin)(?: (?:bir|iki|üç|dört|beş|altı|yedi|sekiz|dokuz))?)"
    suffix = r"(?:['’]?(?:in|ın|un|ün|nin|nın|nun|nün))?"
    operation = r"(?:toplamı|farkı|çarpımı|bölümü)"
    ending = r"(?:kaç(?:tır|tır| eder| yapar)?|nedir)"
    grammar = re.compile(
        rf"(?:{number} ile {number}{suffix} {operation} {ending}|"
        rf"{number} (?:artı|eksi|çarpı|bölü) {number} {ending})[.?!]?", re.IGNORECASE,
    )
    # STT commonly emits a period/comma instead of a question mark.
    interrogative = re.compile(
        r"\b(?:kaç\w*|nasıl|neden|niçin|kim(?:dir|ler)?|ne|nedir|nelerdir|"
        r"nere(?:de|ye|den|si|sidir)|hangi\w*|mı|mi|mu|mü|mıdır|midir|mudur|müdür)\b",
        re.IGNORECASE,
    )
    dependent = re.compile(
        r"\b(?:bu|bunu|bunun|bunlar\w*|bundan|şu|şunu|şunun|o|onu|onun|onlar\w*|"
        r"orada|burada|öyle|böyle|peki|buna|bununla|benim|adım|ismim|bana|beni|için)\b",
        re.IGNORECASE,
    )
    clauses = [c.strip() for c in re.split(r"(?<=[.!?;])\s+|(?<!\d),(?!\d)|\n", text) if c.strip()]
    questions = [c for c in clauses if interrogative.search(c) or "?" in c]
    if len(questions) != 1:
        return ""
    question = questions[0]
    if grammar.fullmatch(question):
        return question
    if dependent.search(question):
        return ""
    marker = interrogative.search(question)
    # Require an explicit subject before the question cue; an implicit subject
    # ("Kaç tane kaldı?") or bare punctuation is not enough to discard context.
    if not marker or marker.start() == 0:
        return ""
    subject = question[:marker.start()].strip()
    if not re.search(r"[a-zA-ZçğıöşüÇĞİÖŞÜ]", subject):
        return ""
    if subject.lower() in {"sonuç", "cevap", "başkent", "toplam", "fiyatı", "fiyat", "tutar"}:
        return ""
    return question



def transcribe(path):
    from faster_whisper import WhisperModel
    model = WhisperModel(
        os.environ.get("LUMOS_STT_MODEL", "small"),
        device="cpu", compute_type="int8", local_files_only=True,
    )
    segments, _ = model.transcribe(path, language="tr", vad_filter=True)
    return " ".join(s.text.strip() for s in segments).strip()


if __name__ == "__main__":
    try:
        text = transcribe(sys.argv[1])
        if not text or len(text) > 8000:
            raise ValueError("empty_or_long_transcript")
        print(json.dumps({"text": text, "candidate": suggest_question(text)}, ensure_ascii=False))
    except Exception:
        # Do not log paths, audio or transcript on failure.
        print(json.dumps({"error": "local_speech_unavailable"}))
        sys.exit(1)
