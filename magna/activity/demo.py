"""Loopback-only preview. No credentials, persistent data, or Discord required."""
import argparse
import os
import secrets
import tempfile

from aiohttp import web

from cogs.timeguessr import TimeGuessr
from magna.activity.access import Identity
from magna.activity.server import create_app

POSTCARDS = [
    dict(Year=1889, Country="France", Location=dict(lat=48.8583, lng=2.2945),
         URL="/postcard.jpg", Description="A Exposição Universal de Paris, na França."),
    dict(Year=1903, Country="United States", Location=dict(lat=40.7411, lng=-73.9897),
         URL="/postcard2.jpg", Description="O edifício Flatiron em Nova York, por volta de 1903."),
]


class DemoAccess:
    mode = "demo"
    client_id = ""

    async def authenticate(self, session, payload):
        name = str(payload.get("name") or "Visitante")[:24]
        uid = str(payload.get("id") or secrets.token_hex(8))[:32]
        return Identity(uid, name, None, "demo", "demo")


class DemoPhotos(TimeGuessr):
    async def fetch_rounds(self, mode, scope, count):
        return (POSTCARDS * 8)[:count]


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--live", action="store_true", help="use the bot's real photo source")
    parser.add_argument("--streets", action="store_true", help="show OpenStreetMap street detail on zoom")
    parser.add_argument("--vite", action="store_true", help="serve the UI with npm run dev")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as directory:
        os.environ["DATA_DIR"] = directory
        photos = TimeGuessr(None) if args.live else DemoPhotos(None)
        if args.vite:
            app = create_app(photos, DemoAccess(), "http://127.0.0.1:5173", dist=None, streets=args.streets)
        else:
            app = create_app(photos, DemoAccess(), "http://127.0.0.1:8787", streets=args.streets)
        web.run_app(app, host="127.0.0.1", port=8787, access_log=None)
