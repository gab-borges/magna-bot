"""Monta activity/public/audio/sfx a partir dos pacotes CC0 da Kenney e de alguns efeitos sintetizados.

1. Baixe de kenney.nl os pacotes Interface Sounds, UI Audio, Impact Sounds, Casino Audio,
   Music Jingles e RPG Audio, e extraia cada um numa pasta com o nome do pacote
   (interface-sounds, ui-audio, impact-sounds, casino-audio, music-jingles, rpg-audio).
2. Rode: python3 activity/tools/sfx/build.py CAMINHO_DOS_PACOTES

Precisa só do ffmpeg. Tudo sai em MP3 mono, porque o WebView do iOS não toca OGG.
"""
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "activity" / "public" / "audio" / "sfx"

# nome final: [arquivos relativos à pasta dos pacotes]
PICKS = {
    "ui_hover": ["ui-audio/Audio/rollover{}.ogg".format(i) for i in (1, 2, 3, 4)],
    "ui_click": ["interface-sounds/Audio/click_00{}.ogg".format(i) for i in (1, 2, 3)],
    "ui_back": ["interface-sounds/Audio/back_00{}.ogg".format(i) for i in (1, 2)],
    "ui_toggle": ["interface-sounds/Audio/switch_00{}.ogg".format(i) for i in (1, 2, 3)],
    "ui_error": ["interface-sounds/Audio/error_00{}.ogg".format(i) for i in (4, 6)],
    "ui_confirm": ["interface-sounds/Audio/confirmation_00{}.ogg".format(i) for i in (1, 2)],
    "ui_open": ["interface-sounds/Audio/maximize_00{}.ogg".format(i) for i in (6, 8)],
    "ui_close": ["interface-sounds/Audio/minimize_00{}.ogg".format(i) for i in (6, 8)],
    "tick": ["interface-sounds/Audio/tick_00{}.ogg".format(i) for i in (1, 2)],
    "select": ["interface-sounds/Audio/select_00{}.ogg".format(i) for i in (1, 2, 3)],
    "drop": ["interface-sounds/Audio/drop_00{}.ogg".format(i) for i in (1, 2, 3)],
    "glass": ["interface-sounds/Audio/glass_00{}.ogg".format(i) for i in (1, 2, 3)],
    "card_flip": ["casino-audio/Audio/card-slide-{}.ogg".format(i) for i in (1, 2, 3, 4)],
    "card_place": ["casino-audio/Audio/card-place-{}.ogg".format(i) for i in (1, 2, 3)],
    "card_shuffle": ["casino-audio/Audio/card-shuffle.ogg"],
    "card_fan": ["casino-audio/Audio/card-fan-{}.ogg".format(i) for i in (1, 2)],
    "chip": ["casino-audio/Audio/chips-stack-{}.ogg".format(i) for i in (1, 2, 3)],
    "chips": ["casino-audio/Audio/chips-collide-{}.ogg".format(i) for i in (1, 2)],
    "coins": ["rpg-audio/Audio/handleCoins.ogg", "rpg-audio/Audio/handleCoins2.ogg"],
    "paper": ["rpg-audio/Audio/bookFlip{}.ogg".format(i) for i in (1, 2, 3)],
    "book_close": ["rpg-audio/Audio/bookClose.ogg"],
    "gavel": ["impact-sounds/Audio/impactWood_heavy_00{}.ogg".format(i) for i in (0, 1, 2)],
    "stamp": ["impact-sounds/Audio/impactPlate_heavy_00{}.ogg".format(i) for i in (0, 1)],
    "pin": ["impact-sounds/Audio/impactGlass_light_00{}.ogg".format(i) for i in (0, 1, 2)],
    "bell": ["impact-sounds/Audio/impactBell_heavy_00{}.ogg".format(i) for i in (0, 1)],
    "punch": ["impact-sounds/Audio/impactPunch_heavy_00{}.ogg".format(i) for i in (0, 1)],
    "latch": ["rpg-audio/Audio/metalLatch.ogg"],
    "door": ["rpg-audio/Audio/doorClose_{}.ogg".format(i) for i in (1, 2)],
    # Jingles: os números 02, 10 e 15 sobem (vitória); 01, 05 e 14 descem (derrota).
    "win_hit": ["music-jingles/Audio/Hit jingles/jingles_HIT{}.ogg".format(i) for i in ("06", "04")],
    "win_steel": ["music-jingles/Audio/Steel jingles/jingles_STEEL{}.ogg".format(i) for i in ("02", "10", "15")],
    "lose_steel": ["music-jingles/Audio/Steel jingles/jingles_STEEL{}.ogg".format(i) for i in ("01", "14")],
    "win_sax": ["music-jingles/Audio/Sax jingles/jingles_SAX{}.ogg".format(i) for i in ("02", "10", "15")],
    "lose_sax": ["music-jingles/Audio/Sax jingles/jingles_SAX{}.ogg".format(i) for i in ("01", "05", "14")],
    "win_pizzi": ["music-jingles/Audio/Pizzicato jingles/jingles_PIZZI{}.ogg".format(i) for i in ("02", "10", "15")],
    "lose_pizzi": ["music-jingles/Audio/Pizzicato jingles/jingles_PIZZI{}.ogg".format(i) for i in ("01", "05", "14")],
    "sting_hit": ["music-jingles/Audio/Hit jingles/jingles_HIT{}.ogg".format(i) for i in ("11", "15")],
}

# Efeitos de transição que não existem nos pacotes, gerados com o ffmpeg.
SYNTH = {
    # Ruído rosa com filtro que varre de grave para agudo e volta: o "vush" da troca de cena.
    "whoosh": "anoisesrc=d=0.7:c=pink:a=0.9,lowpass=f=5200,highpass=f=180,"
              "afade=t=in:d=0.32:curve=exp,afade=t=out:st=0.34:d=0.36:curve=exp,"
              "aphaser=type=t:speed=1.6:decay=0.5,volume=8",
    # Subida tensa antes de uma revelação.
    "riser": "sine=f=220:d=1.6,asetrate=44100*1.0,vibrato=f=7:d=0.3,"
             "aeval=val(0)*(0.2+0.8*t/1.6):c=same,afade=t=in:d=0.4,afade=t=out:st=1.45:d=0.15,volume=6",
    # Rufar de tambor: ruído curto repetido 18 vezes por segundo, crescendo.
    "drumroll": "anoisesrc=d=1.8:c=brown:a=1,"
                "aeval=val(0)*(0.5+0.5*sin(2*PI*18*t))*(0.25+0.75*t/1.8):c=same,"
                "lowpass=f=1400,highpass=f=90,afade=t=out:st=1.65:d=0.15",
    # Batida de impacto grave para os letreiros de fase.
    "stinger": "sine=f=58:d=0.9,aeval=val(0)*exp(-4*t):c=same,"
               "volume=2.2,alimiter=limit=0.95",
    # Batimento cardíaco para os últimos segundos.
    "heartbeat": "sine=f=52:d=0.8,aeval=val(0)*(exp(-18*t)+0.8*exp(-18*max(0\\,t-0.22))*gte(t\\,0.22)):c=same,"
                 "volume=3,alimiter=limit=0.95",
}


def encode(args, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-y", *args,
                    "-af", "alimiter=limit=0.9,aresample=44100", "-ac", "1",
                    "-c:a", "libmp3lame", "-b:a", "96k", str(target)], check=True)


def main():
    packs = Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()
    missing = []
    for name, files in PICKS.items():
        for i, rel in enumerate(files):
            src = packs / rel
            if not src.exists():
                missing.append(rel)
                continue
            encode(["-i", str(src)], OUT / f"{name}_{i + 1}.mp3")
    for name, graph in SYNTH.items():
        encode(["-f", "lavfi", "-i", graph], OUT / f"{name}_1.mp3")
    if missing:
        print("faltaram:", *missing, sep="\n  ")
    print(len(list(OUT.glob("*.mp3"))), "efeitos em", OUT)


if __name__ == "__main__":
    main()
