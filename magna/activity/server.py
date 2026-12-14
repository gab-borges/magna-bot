"""Single-process game service. No access to the Magna bot or its environment."""
import asyncio
import logging
import secrets
import time
from pathlib import Path

import aiohttp
from aiohttp import web
from yarl import URL

from magna import countries
from magna.activity.game import Room
from magna.storage import data_file

DIST = Path(__file__).resolve().parents[2] / "activity" / "dist"
MAX_PHOTO = 12 * 1024 * 1024
MAX_CONNECTIONS = 96
IDLE_SECONDS = 120
SESSION_SECONDS = 2 * 60 * 60
# Touched while anyone is connected, so the server's update script can hold
# off recreating the container mid-game. It goes stale on its own if we die.
ACTIVITY_FILE = "game_active"

logger = logging.getLogger(__name__)


async def download_photo(session, url):
    """Only current game photos from the upstream image CDN. Never an arbitrary URL."""
    target = URL(url)
    if (target.scheme != "https" or target.host != "images.timeguessr.com"
            or target.port != 443 or target.user is not None):
        raise web.HTTPBadGateway()
    async with session.get(target, allow_redirects=False) as response:
        if response.status != 200 or response.content_type not in {
            "image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"
        }:
            raise web.HTTPBadGateway()
        data = bytearray()
        async for chunk in response.content.iter_chunked(65536):
            data.extend(chunk)
            if len(data) > MAX_PHOTO:
                raise web.HTTPBadGateway()
        return bytes(data), response.content_type


class Table:
    """One broadcast loop and one current image cache per room."""

    def __init__(self, cog, scope):
        self.dirty = asyncio.Event()
        self.game = Room(cog, scope, self.dirty.set)
        self.clients = {}
        self.empty_since = None
        self.image = None
        self.image_lock = asyncio.Lock()
        self.writer = asyncio.create_task(self.broadcast())

    async def broadcast(self):
        while True:
            await self.dirty.wait()
            self.dirty.clear()
            if self.image and self.image[0] != self.game.photo_token:
                self.image = None
            await asyncio.gather(*(self.send(ws, self.game.snapshot(uid))
                                   for ws, uid in self.clients.items()))

    @staticmethod
    async def send(ws, state):
        try:
            await asyncio.wait_for(ws.send_json(state), timeout=5)
        except (ConnectionError, TimeoutError, aiohttp.ClientError):
            await ws.close()

    async def photo(self, token, session):
        async with self.image_lock:
            if token != self.game.photo_token:
                raise web.HTTPNotFound()
            if not self.image or self.image[0] != token:
                try:
                    data, kind = await download_photo(session, self.game.photo_url)
                except (aiohttp.ClientError, TimeoutError, ValueError):
                    raise web.HTTPBadGateway() from None
                if token != self.game.photo_token:
                    raise web.HTTPNotFound()
                self.image = token, data, kind
            _, data, kind = self.image
            return web.Response(body=data, content_type=kind,
                                headers={"Cache-Control": "private, max-age=120"})

    async def play(self, ws, user):
        self.clients[ws] = user.uid
        self.empty_since = None
        self.game.join(user.uid, user.name, user.avatar)
        try:
            start, actions = time.monotonic(), 0
            async for message in ws:
                if message.type != aiohttp.WSMsgType.TEXT:
                    break
                now = time.monotonic()
                if now - start >= 1:
                    start, actions = now, 0
                actions += 1
                if actions > 20:
                    await ws.close(code=1008)
                    break
                try:
                    command = message.json()
                except (ValueError, RecursionError):
                    break
                try:
                    self.game.handle(user.uid, command)
                except ValueError as exc:
                    await ws.send_json({"type": "error", "message": str(exc)})
        finally:
            self.clients.pop(ws)
            if user.uid not in self.clients.values():
                self.game.leave(user.uid)
            if not self.clients:
                self.empty_since = time.monotonic()

    async def close(self):
        self.writer.cancel()
        await asyncio.gather(self.writer, return_exceptions=True)
        await self.game.close()


class Service:
    def __init__(self, cog, access, origin):
        self.cog, self.access, self.origin = cog, access, origin
        self.tables = {}
        self.sockets = set()
        self.resumes = {}
        self.session = None

    async def resources(self, app):
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=12)) as session:
            self.session = session
            cleanup = asyncio.create_task(self.cleanup())
            try:
                yield
            finally:
                cleanup.cancel()
                await asyncio.gather(cleanup, return_exceptions=True)
                await asyncio.gather(*(table.close() for table in self.tables.values()))

    async def shutdown(self, app):
        await asyncio.gather(*(ws.close(code=1001) for ws in list(self.sockets)))

    def mark_activity(self):
        """Touch the activity file while anyone is connected, else remove it."""
        path = Path(data_file(ACTIVITY_FILE))
        try:
            if self.sockets:
                path.touch()
            else:
                path.unlink(missing_ok=True)
        except OSError:
            logger.exception("Could not update %s", path)

    async def cleanup(self):
        while True:
            await asyncio.sleep(30)
            self.mark_activity()
            now = time.monotonic()
            for key, table in list(self.tables.items()):
                if table.empty_since and now - table.empty_since > IDLE_SECONDS:
                    del self.tables[key]
                    await table.close()
            for token, (expires, _) in list(self.resumes.items()):
                if expires <= now:
                    del self.resumes[token]

    async def config(self, request):
        return web.json_response({
            "mode": self.access.mode,
            "clientId": self.access.client_id,
            "countries": sorted({c.name for c in countries.index().values()}, key=countries.normalize),
        }, headers={"Cache-Control": "no-store"})

    async def exchange(self, request):
        if self.access.mode != "discord" or request.content_type != "application/json":
            raise web.HTTPForbidden()
        try:
            body = await request.json()
            code = body.get("code") if isinstance(body, dict) else None
            if not isinstance(code, str) or not 0 < len(code) <= 512:
                raise web.HTTPBadRequest()
            token = await self.access.exchange(self.session, code)
        except (ValueError, RecursionError, aiohttp.ClientError, TimeoutError):
            raise web.HTTPForbidden() from None
        return web.json_response({"accessToken": token}, headers={"Cache-Control": "no-store"})

    async def photo(self, request):
        token = request.match_info["token"]
        for table in self.tables.values():
            if table.game.photo_token == token:
                if self.access.mode == "demo" and table.game.photo_url in ("/postcard.jpg", "/postcard2.jpg"):
                    raise web.HTTPFound(table.game.photo_url)
                return await table.photo(token, self.session)
        raise web.HTTPNotFound()

    async def login(self, ws):
        message = await ws.receive(timeout=8)
        if message.type != aiohttp.WSMsgType.TEXT:
            return None
        try:
            body = message.json()
        except (ValueError, RecursionError):
            return None
        if not isinstance(body, dict):
            return None
        if self.access.mode == "browser":
            resume = body.get("resume")
            if isinstance(resume, str):
                previous = self.resumes.get(resume)
                if not previous or previous[0] <= time.monotonic():
                    raise ValueError("Sessão expirada. Use /timeguessr_web novamente.")
                return previous
        user = await self.access.authenticate(self.session, body)
        expires = time.monotonic() + SESSION_SECONDS
        if self.access.mode == "browser":
            token = secrets.token_urlsafe(32)
            self.resumes[token] = expires, user
            await ws.send_json({"type": "session", "token": token})
        return expires, user

    async def socket(self, request):
        if self.access.mode != "discord" and request.headers.get("Origin") != self.origin:
            raise web.HTTPForbidden()
        if len(self.sockets) >= MAX_CONNECTIONS:
            raise web.HTTPServiceUnavailable()
        ws = web.WebSocketResponse(heartbeat=25, max_msg_size=4096, compress=False)
        self.sockets.add(ws)
        try:
            await ws.prepare(request)
            try:
                login = await self.login(ws)
            except ValueError as exc:
                await ws.send_json({"type": "denied", "message": str(exc)})
                return ws
            except (aiohttp.ClientError, TimeoutError):
                await ws.send_json({"type": "denied", "message": "Não consegui verificar o acesso."})
                return ws
            if login:
                expires, user = login
                key = (user.scope, user.room)
                if key not in self.tables:
                    self.tables[key] = Table(self.cog, user.scope)
                try:
                    async with asyncio.timeout(expires - time.monotonic()):
                        await self.tables[key].play(ws, user)
                except TimeoutError:
                    await ws.close(code=4001)
        finally:
            self.sockets.discard(ws)
            if ws.prepared:
                await ws.close()
        return ws


async def headers(request, response):
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        "font-src 'self' data:; img-src 'self' data: https://cdn.discordapp.com; object-src 'none'; "
        "base-uri 'none'; form-action 'none'"
    )


def create_app(cog, access, origin="", dist=DIST):
    service = Service(cog, access, origin)
    app = web.Application(client_max_size=4096)
    app.cleanup_ctx.append(service.resources)
    app.on_shutdown.append(service.shutdown)
    app.on_response_prepare.append(headers)
    app.router.add_get("/api/config", service.config)
    app.router.add_post("/api/token", service.exchange)
    app.router.add_get("/api/photo/{token}", service.photo)
    app.router.add_get("/api/ws", service.socket)
    if dist:
        async def index(request):
            return web.FileResponse(dist / "index.html", headers={"Cache-Control": "no-cache"})

        app.router.add_get("/", index)
        app.router.add_static("/", dist)
    return app
