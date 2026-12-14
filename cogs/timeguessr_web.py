"""Optional browser launch for voice calls where an Activity isn't available."""
import os

import discord
from discord import app_commands
from discord.ext import commands

from magna.activity.access import Invitations
from magna.activity.config import game_url, guild_ids


class TimeGuessrWeb(commands.Cog):
    def __init__(self):
        self.url = game_url()
        self.invitations = Invitations(os.environ["GAME_SIGNING_KEY"], guild_ids())

    @app_commands.command(name="timeguessr_web", description="Abra Magna TimeGuessr na sala da sua call")
    @app_commands.guild_only()
    async def timeguessr_web(self, interaction: discord.Interaction):
        try:
            ticket = self.invitations.issue(interaction.user)
        except ValueError as exc:
            await interaction.response.send_message(str(exc), ephemeral=True)
            return

        url = f"{self.url}/#{ticket}"
        text = ("Seu link é pessoal e vale por 2 minutos. Cada amigo na call deve usar "
                "`/timeguessr_web` para entrar na mesma sala. Não compartilhe o link.")
        if len(url) > 512:
            await interaction.response.send_message(
                f"{text}\n[Abrir Magna TimeGuessr](<{url}>)", ephemeral=True)
            return
        view = discord.ui.View(timeout=120)
        view.add_item(discord.ui.Button(label="Abrir Magna TimeGuessr", url=url))
        await interaction.response.send_message(text, view=view, ephemeral=True)


async def setup(bot):
    if os.getenv("GAME_SIGNING_KEY"):
        await bot.add_cog(TimeGuessrWeb())
