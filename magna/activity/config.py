"""Environment shared by the bot and the separate game service."""
import os
import re


def guild_ids():
    ids = {item.strip() for item in os.getenv("GAME_GUILDS", "").split(",")}
    if any(not re.fullmatch("[0-9]{1,20}", value) for value in ids):
        raise ValueError("Defina GAME_GUILDS com os IDs de servidores separados por vírgula.")
    return ids


def game_url():
    origin = os.getenv("GAME_URL", "").rstrip("/")
    if not re.fullmatch(r"https://[a-z0-9][a-z0-9.-]+[a-z0-9]", origin):
        raise ValueError("GAME_URL deve conter a origem HTTPS do jogo, sem caminho.")
    return origin
