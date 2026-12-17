"""Gera a dublagem da Magna (activity/public/vo/**.mp3) a partir de lines.txt.

Tudo roda localmente na GPU, com modelos de licença aberta:
- Chatterbox Multilingual (MIT) clona a voz de reference.wav, montada com falas que já
  estavam no jogo, para a Magna manter uma voz só. Sem a referência, a Kokoro-82M
  (Apache-2.0, voz pf_dora) grava uma nova em português do Brasil.
- faster-whisper confere cada tomada; fica a que a transcrição mais confirma.

Uso, a partir da raiz do repositório:
    activity/tools/voice/.venv/bin/python activity/tools/voice/generate.py [filtro] [--takes N] [--force]
    activity/tools/voice/.venv/bin/python activity/tools/voice/generate.py --names "Ana,Bruno"  # nomes privados

Os nomes de jogadores vão para data/vo/names/ (fora do git), que o servidor serve em /api/vo/names.
"""
import argparse
import difflib
import glob
import os
import re
import subprocess
import sys
import tempfile
import unicodedata
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
OUT = ROOT / "activity" / "public" / "vo"
NAMES_OUT = ROOT / "data" / "vo" / "names"
REFERENCE = HERE / "reference.wav"
REFERENCE_TEXT = (
    "Boa noite, boa noite! Eu sou a Magna, e hoje a casa está cheia. "
    "Preparem os palpites, afiem a língua, porque aqui ninguém sai sem uma boa história pra contar."
)

# ctranslate2 (faster-whisper) procura as bibliotecas CUDA que vêm com o PyTorch.
libs = glob.glob(str(HERE / ".venv/lib/python*/site-packages/nvidia/*/lib"))
if libs and os.environ.get("_VO_LIBS") != "1":
    env = dict(os.environ, _VO_LIBS="1", LD_LIBRARY_PATH=":".join(libs + [os.environ.get("LD_LIBRARY_PATH", "")]))
    os.execve(sys.executable, [sys.executable, *sys.argv], env)

import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402


def parse_lines():
    for raw in (HERE / "lines.txt").read_text().splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        parts = [p.strip() for p in line.split("|")]
        path, text, intensity = parts[0], parts[1], float(parts[2])
        expected = parts[3] if len(parts) > 3 and parts[3] else text
        yield path, text, intensity, expected


def normalize(text):
    text = unicodedata.normalize("NFD", text.lower())
    text = "".join(c for c in text if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9 ]+", "", re.sub(r"\s+", " ", text)).strip()


def similarity(a, b):
    return difflib.SequenceMatcher(None, normalize(a), normalize(b)).ratio()


def make_reference():
    if REFERENCE.exists():
        return
    from kokoro import KPipeline
    pipe = KPipeline(lang_code="p", repo_id="hexgrad/Kokoro-82M")
    chunks = [np.asarray(audio) for _, _, audio in pipe(REFERENCE_TEXT, voice="pf_dora", speed=1.02)]
    sf.write(REFERENCE, np.concatenate(chunks), 24000)
    print("referência gravada:", REFERENCE)


_kokoro = None


def kokoro(text):
    global _kokoro
    if _kokoro is None:
        from kokoro import KPipeline
        _kokoro = KPipeline(lang_code="p", repo_id="hexgrad/Kokoro-82M")
    # Mesma taxa do Chatterbox (24 kHz).
    return np.concatenate([np.asarray(a) for _, _, a in _kokoro(text, voice="pf_dora")])


def encode(wav, sr, target):
    """Corta o silêncio das pontas, nivela em -16 LUFS e salva em MP3 mono."""
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(suffix=".wav") as tmp:
        sf.write(tmp.name, wav, sr)
        filters = (
            "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.03,"
            "areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.08,areverse,"
            "afade=t=in:d=0.01,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=44100"
        )
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", tmp.name, "-af", filters,
                        "-ac", "1", "-c:a", "libmp3lame", "-b:a", "80k", str(target)], check=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("filter", nargs="?", default="", help="só os caminhos que contêm este texto")
    parser.add_argument("--takes", type=int, default=3)
    parser.add_argument("--force", action="store_true", help="refaz clipes que já existem")
    parser.add_argument("--names", help="nomes separados por vírgula, gravados em data/vo/names")
    args = parser.parse_args()

    if args.names:
        from voice_names import slug
        jobs = [(None, n.strip(), 0.7, n.strip(), NAMES_OUT / (slug(n) + ".mp3"))
                for n in args.names.split(",") if n.strip()]
    else:
        jobs = [(p, t, i, e, OUT / (p + ".mp3")) for p, t, i, e in parse_lines() if args.filter in p]
    jobs = [j for j in jobs if args.force or not j[4].exists()]
    if not jobs:
        print("nada a gerar")
        return

    make_reference()
    import torch
    from chatterbox.mtl_tts import ChatterboxMultilingualTTS
    from faster_whisper import WhisperModel
    tts = ChatterboxMultilingualTTS.from_pretrained(device="cuda")
    asr = WhisperModel("large-v3-turbo", device="cuda", compute_type="float16")

    report = []
    for path, text, intensity, expected, target in jobs:
        best = None
        for take in range(args.takes):
            torch.manual_seed(1000 + take)
            try:
                wav = tts.generate(text, language_id="pt", audio_prompt_path=str(REFERENCE),
                                   exaggeration=intensity, cfg_weight=0.45 if intensity >= 0.8 else 0.5,
                                   temperature=0.75)
                wav = wav.squeeze().cpu().numpy()
            except (IndexError, RuntimeError):
                # O Chatterbox falha em falas muito curtas; a Kokoro lê a mesma voz de referência.
                wav = kokoro(text)
            with tempfile.NamedTemporaryFile(suffix=".wav") as tmp:
                sf.write(tmp.name, wav, tts.sr)
                segments, _ = asr.transcribe(tmp.name, language="pt", beam_size=5, word_timestamps=True)
                segments = list(segments)
                heard = " ".join(s.text.strip() for s in segments)
            words = [w for seg in segments for w in (seg.words or [])]
            if words:
                # Corta respiração ou sílabas inventadas depois da última palavra.
                start = max(0, int((words[0].start - 0.08) * tts.sr))
                end = min(len(wav), int((words[-1].end + 0.22) * tts.sr))
                wav = wav[start:end]
            score = similarity(heard, expected)
            # Entre tomadas igualmente fiéis, prefere a mais enxuta.
            seconds = len(wav) / tts.sr
            score -= 0.02 * max(0, seconds - (0.5 + 0.085 * len(text)))
            if best is None or score > best[0]:
                best = (score, wav, heard)
            if score >= 0.97:
                break
        score, wav, heard = best
        encode(wav, tts.sr, target)
        flag = "" if score >= 0.85 else "  <-- revisar"
        report.append(f"{score:.2f}  {target.relative_to(ROOT)}  ouviu: {heard!r}{flag}")
        print(report[-1], flush=True)

    print("\n".join(["", "Resumo:"] + sorted(report)))


if __name__ == "__main__":
    main()
