"""Corta uma tomada do ElevenLabs em uma fala por arquivo de public/vo/.

Uso: python split_take.py tomada.mp3 words.json saida1.mp3 saida2.mp3 ...

Gere várias falas numa tomada só, cada uma começando com uma tag de emoção
([excited], [whispers]...) e separadas por linha em branco. words.json é a lista
"words" que o ElevenLabs devolve com os tempos de cada palavra. O corte fica logo
depois do fim da fala anterior: os tempos das tags chegam atrasados e cortar
nelas come o começo da palavra. Cada pedaço passa pelo mesmo tratamento do
generate.py (silêncio das pontas, -16 LUFS, MP3 mono de 80 kbps).
"""
import json
import subprocess
import sys
from pathlib import Path

FILTERS = (
    "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.03,"
    "areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.08,areverse,"
    "afade=t=in:d=0.01,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=44100"
)


def cut_points(words):
    """Início de cada fala: 50 ms depois da última palavra da fala anterior."""
    points = []
    for i, word in enumerate(words):
        if not word["text"].startswith("["):
            continue
        spoken = [w for w in words[:i] if not w["text"].startswith("[")]
        points.append(min(word["start"], spoken[-1]["end"] + 0.05) if spoken else 0.0)
    return points


def main():
    take, words_file, *targets = sys.argv[1:]
    points = cut_points(json.loads(Path(words_file).read_text()))
    if len(points) != len(targets):
        sys.exit(f"{len(points)} falas na tomada, {len(targets)} destinos")
    for i, target in enumerate(targets):
        cmd = ["ffmpeg", "-loglevel", "error", "-y", "-i", take, "-ss", f"{points[i]:.3f}"]
        if i + 1 < len(points):
            cmd += ["-to", f"{points[i + 1]:.3f}"]
        Path(target).parent.mkdir(parents=True, exist_ok=True)
        cmd += ["-af", FILTERS, "-ac", "1", "-c:a", "libmp3lame", "-b:a", "80k", target]
        subprocess.run(cmd, check=True)
        print(target)


if __name__ == "__main__":
    main()
