"""Run the game in its own container with a dedicated DATA_DIR."""
import logging
import os

from aiohttp import web

from cogs.timeguessr import TimeGuessr
from magna.activity.access import Access
from magna.activity.config import game_url, guild_ids
from magna.activity.discord_quotes import DiscordQuotes
from magna.activity.server import create_app


def application():
    mode = os.getenv("GAME_MODE", "discord")
    access = Access(
        mode, guild_ids(), verify_key_hex=os.getenv("GAME_VERIFY_KEY", ""),
        client_id=os.getenv("ACTIVITY_CLIENT_ID", ""),
        client_secret=os.getenv("ACTIVITY_CLIENT_SECRET", ""),
        bot_token=os.getenv("ACTIVITY_BOT_TOKEN", ""),
    )
    sources = {}
    if mode == "discord":
        sources = DiscordQuotes.configured(os.getenv("QUEM_DISCORD", ""), access.guilds,
                                           os.getenv("ACTIVITY_BOT_TOKEN", ""))
    return create_app(TimeGuessr(None), access, game_url() if mode == "browser" else "", quotes=sources)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    web.run_app(application(), host="0.0.0.0", port=8787, access_log=None, shutdown_timeout=5)
