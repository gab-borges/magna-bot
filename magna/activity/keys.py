"""Create separate environment files for the bot and the browser game."""
import os
from pathlib import Path

from nacl.signing import SigningKey

from magna.activity.config import game_url, guild_ids


def generate():
    common = f"GAME_URL={game_url()}\nGAME_GUILDS={','.join(sorted(guild_ids()))}\n"
    private = SigningKey.generate()
    # Never print secrets or overwrite an existing key pair.
    bot = Path(".env.invites")
    game = Path(".env.game")
    if bot.exists() or game.exists():
        raise SystemExit("Arquivos existentes. Nenhuma chave foi alterada.")
    os.umask(0o077)
    with bot.open("x") as f:
        f.write(common + f"GAME_SIGNING_KEY={bytes(private).hex()}\n")
    with game.open("x") as f:
        f.write(common + f"GAME_MODE=browser\nGAME_VERIFY_KEY={bytes(private.verify_key).hex()}\n")


if __name__ == "__main__":
    generate()
