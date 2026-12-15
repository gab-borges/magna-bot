"""Single-process game service. No access to the Magna bot or its environment."""
import asyncio
import io
import logging
import math
import os
import re
import secrets
import tempfile
import time
from functools import partial
from pathlib import Path

import aiohttp
from aiohttp import web
from PIL import Image, ImageOps
from yarl import URL

from magna import countries
from magna.activity.game import Room
from magna.activity.tiles import StreetTiles
from magna.storage import data_file

DIST = Path(__file__).resolve().parents[2] / "activity" / "dist"
MAX_PHOTO = 12 * 1024 * 1024
# The CDN can take 15 s for a large photo here, longer than the session's default.
PHOTO_TIMEOUT = aiohttp.ClientTimeout(total=60, sock_read=20)
# All remaining photos in the match stay warm in memory, downloaded in round order.
PRELOAD = 15
# Photos are re-encoded no larger than this: about half the bytes, still sharp when zoomed.
PHOTO_SIDE = 2560
PHOTO_QUALITY = 82
PHOTO_PIXELS = 50_000_000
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
    async with session.get(target, allow_redirects=False, timeout=PHOTO_TIMEOUT) as response:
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


MEDIA_HOSTS = re.compile(r"cdn\.discordapp\.com|media\.discordapp\.net|images-ext-[0-9]+\.discordapp\.net")
MEDIA_TYPES = {"image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "video/mp4", "video/webm"}
MAX_MEDIA = 12 * 1024 * 1024
# Pictures of the current Quem disse isso? conversations kept in memory per room.
MEDIA_CACHE = 24
# A clip as an animated WebP, for a browser that can't play the video itself.
ANIMATION_SECONDS, ANIMATION_WIDTH, ANIMATION_TIMEOUT = 10, 480, 30


async def download_media(session, url):
    """Only pictures and videos Discord itself serves, for a token of the current round."""
    target = URL(url)
    if (target.scheme != "https" or not MEDIA_HOSTS.fullmatch(target.host or "")
            or target.port != 443 or target.user is not None):
        raise web.HTTPBadGateway()
    async with session.get(target, allow_redirects=False, timeout=PHOTO_TIMEOUT) as response:
        if response.status != 200 or response.content_type not in MEDIA_TYPES:
            raise web.HTTPBadGateway()
        data = bytearray()
        async for chunk in response.content.iter_chunked(65536):
            data.extend(chunk)
            if len(data) > MAX_MEDIA:
                raise web.HTTPBadGateway()
        return bytes(data), response.content_type


async def animate(data, kind):
    """The first seconds of a video as an animated WebP. Pictures come back as they are."""
    if not kind.startswith("video/"):
        return data, kind
    with tempfile.TemporaryDirectory() as folder:
        source, target = Path(folder, "clip"), Path(folder, "clip.webp")
        source.write_bytes(data)
        process = await asyncio.create_subprocess_exec(
            "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-t", str(ANIMATION_SECONDS),
            "-i", str(source), "-an", "-vf", f"fps=12,scale='min({ANIMATION_WIDTH},iw)':-2",
            "-loop", "0", "-c:v", "libwebp_anim", "-quality", "60", "-y", str(target),
            stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
        try:
            async with asyncio.timeout(ANIMATION_TIMEOUT):
                await process.wait()
        except (TimeoutError, asyncio.CancelledError):
            process.kill()
            await process.wait()
            raise
        if process.returncode or not target.exists():
            raise web.HTTPBadGateway()
        return target.read_bytes(), "image/webp"


async def media_or_animation(session, url, animated):
    data, kind = await download_media(session, url)
    return await animate(data, kind) if animated else (data, kind)


def shrink(data, kind):
    """WebP at most PHOTO_SIDE wide, or the original if that is not smaller or not a photo."""
    try:
        with Image.open(io.BytesIO(data)) as original:
            if original.width * original.height > PHOTO_PIXELS:
                return data, kind
            image = ImageOps.exif_transpose(original).convert("RGB")
        image.thumbnail((PHOTO_SIDE, PHOTO_SIDE), Image.Resampling.LANCZOS)
        out = io.BytesIO()
        image.save(out, "WEBP", quality=PHOTO_QUALITY, method=4)
    except (OSError, ValueError, Image.DecompressionBombError):
        return data, kind
    return (out.getvalue(), "image/webp") if out.tell() < len(data) else (data, kind)


def _settle(task):
    # Failures are reported to whoever requests the photo, not to the event loop.
    if not task.cancelled():
        task.exception()


class Table:
    """One broadcast loop and one photo cache per room."""

    def __init__(self, cog, scope, session, streets, source=None):
        self.map_key = secrets.token_urlsafe(24) if streets else None
        self.dirty = asyncio.Event()
        self.game = Room(cog, scope, self.dirty.set,
                         quotes=partial(source.fetch, session) if source else None,
                         context=partial(source.context, session) if source else None)
        self.clients = {}
        self.empty_since = None
        self.session = session
        self.images = {}  # upstream URL -> download task
        self.media = {}  # Discord URL -> download task, oldest first
        self.downloads = asyncio.Semaphore(1)
        self.writer = asyncio.create_task(self.broadcast())

    async def broadcast(self):
        while True:
            await self.dirty.wait()
            self.dirty.clear()
            self.preload()
            await asyncio.gather(*(self.send(ws, dict(self.game.snapshot(uid), mapKey=self.map_key))
                                   for ws, uid in self.clients.items()))

    def download(self, url):
        async def fetch():
            async with self.downloads:  # one at a time, so the current photo comes first
                data, kind = await download_photo(self.session, url)
                return await asyncio.to_thread(shrink, data, kind)
        task = self.images[url] = asyncio.create_task(fetch())
        task.add_done_callback(_settle)
        return task

    def preload(self):
        """Fetch this round's photo and the next ones before anyone asks for them."""
        game = self.game
        start = game.round - 1
        wanted = [r["URL"] for r in game.rounds[start:start + PRELOAD]] if game.photo_token else []
        for url in list(self.images):
            if url not in wanted:
                self.images.pop(url).cancel()
        for url in wanted:
            if url not in self.images:
                self.download(url)

    @staticmethod
    async def send(ws, state):
        try:
            await asyncio.wait_for(ws.send_json(state), timeout=5)
        except (ConnectionError, TimeoutError, aiohttp.ClientError):
            await ws.close()

    async def photo(self, url):
        task = self.images.get(url)
        if task is None or task.done() and not task.cancelled() and task.exception():
            task = self.download(url)  # never requested yet, or a retry after a failure
        try:
            # Shared by every player: one leaving must not cancel it for the others.
            data, kind = await asyncio.shield(task)
        except asyncio.CancelledError:
            if task.cancelled():
                raise web.HTTPNotFound() from None  # the game moved past this photo
            raise
        except (aiohttp.ClientError, TimeoutError, ValueError, web.HTTPBadGateway):
            raise web.HTTPBadGateway() from None
        # Each token names one photo forever, so browsers can keep what they downloaded early.
        return web.Response(body=data, content_type=kind,
                            headers={"Cache-Control": "private, max-age=3600, immutable"})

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
                if isinstance(command, dict) and command.get("type") == "ping":
                    # Answered here, outside the game, so the client can time the round trip.
                    sent = command.get("t")
                    if type(sent) in (int, float) and math.isfinite(sent):
                        await ws.send_json({"type": "pong", "t": sent})
                    self.game.set_latency(user.uid, command.get("rtt"))
                    continue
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

    async def media_file(self, url, animated=False):
        key = (url, animated)
        task = self.media.pop(key, None)
        if task is None or task.done() and not task.cancelled() and task.exception():
            task = asyncio.create_task(media_or_animation(self.session, url, animated))
            task.add_done_callback(_settle)
        self.media[key] = task  # most recently used last
        while len(self.media) > MEDIA_CACHE:
            self.media.pop(next(iter(self.media))).cancel()
        try:
            data, kind = await asyncio.shield(task)
        except asyncio.CancelledError:
            if task.cancelled():
                raise web.HTTPNotFound() from None
            raise
        except (aiohttp.ClientError, TimeoutError, ValueError, OSError, web.HTTPBadGateway):
            raise web.HTTPBadGateway() from None
        return web.Response(body=data, content_type=kind,
                            headers={"Cache-Control": "private, max-age=3600, immutable"})

    async def close(self):
        self.writer.cancel()
        await asyncio.gather(self.writer, return_exceptions=True)
        for task in (*self.images.values(), *self.media.values()):
            task.cancel()
        await self.game.close()


class Service:
    def __init__(self, cog, access, origin, streets=True, quotes=None):
        self.quotes = quotes if quotes and access.mode in ("discord", "demo") else {}
        self.streets = streets
        self.cog, self.access, self.origin = cog, access, origin
        self.tables = {}
        self.tiles = StreetTiles()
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
                await self.tiles.close()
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
            url = table.game.photo_for(token)
            if url:
                if self.access.mode == "demo" and url in ("/postcard.jpg", "/postcard2.jpg"):
                    raise web.HTTPFound(url)
                return await table.photo(url)
        raise web.HTTPNotFound()

    async def media(self, request):
        token = request.match_info["token"]
        for table in self.tables.values():
            url = table.game.media_for(token)
            if url:
                # ?as=webp: the browser couldn't play the clip, so send it as a picture.
                return await table.media_file(url, animated=request.query.get("as") == "webp")
        raise web.HTTPNotFound()

    async def tile(self, request):
        params = request.match_info
        if not any(t.map_key == params["key"] and t.clients and t.game.photo_token
                   for t in self.tables.values()):
            raise web.HTTPNotFound()
        z, x, y = (int(params[k]) for k in ("z", "x", "y"))
        if not 8 <= z <= 19 or max(x, y) >= 2 ** z:
            raise web.HTTPNotFound()
        # Only the origin is needed. Never forward the session or game URL.
        referer = None
        if source := request.headers.get("Referer"):
            try:
                url = URL(source)
                if url.scheme in ("http", "https"):
                    referer = str(url.origin()) + "/"
            except ValueError:
                raise web.HTTPBadRequest() from None
        tile = await self.tiles.get(self.session, f"{z}/{x}/{y}", referer)
        ttl = max(0, int(tile.expires - time.monotonic()))
        return web.Response(body=tile.data, content_type="image/png",
                            headers={"Cache-Control": f"private, max-age={ttl}"})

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

    async def voice_names(self, request):
        root = voice_names_dir()
        names = []
        if root.is_dir():
            for entry in sorted(root.iterdir()):
                if entry.is_file() and entry.suffix == ".mp3" and VOICE_NAME_SLUG.match(entry.stem):
                    names.append(entry.stem)
        return web.json_response({"names": names}, headers={"Cache-Control": "no-cache"})

    async def voice_name_clip(self, request):
        slug = request.match_info["slug"]
        if not VOICE_NAME_SLUG.match(slug):
            raise web.HTTPNotFound()
        path = voice_names_dir() / f"{slug}.mp3"
        if not path.is_file():
            raise web.HTTPNotFound()
        return web.FileResponse(path, headers={"Cache-Control": "public, max-age=3600"})

    async def socket(self, request):
        if self.access.mode != "discord" and request.headers.get("Origin") != self.origin:
            raise web.HTTPForbidden()
        if len(self.sockets) >= MAX_CONNECTIONS:
            raise web.HTTPServiceUnavailable()
        # A full card of Quem disse isso? with accents and emoji is the largest message.
        ws = web.WebSocketResponse(heartbeat=25, max_msg_size=12 * 1024, compress=False)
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
                    self.tables[key] = Table(self.cog, user.scope, self.session, self.streets,
                                             self.quotes.get(user.scope))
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


VOICE_NAME_SLUG = re.compile(r"^[a-z0-9_-]{1,32}$")


def voice_names_dir() -> Path:
    custom = os.getenv("VO_NAMES_DIR", "").strip()
    if custom:
        return Path(custom)
    return Path(os.getenv("DATA_DIR", "data")) / "vo" / "names"


async def headers(request, response):
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        "font-src 'self' data:; img-src 'self' data: https://cdn.discordapp.com; object-src 'none'; "
        "base-uri 'none'; form-action 'none'"
    )


def create_app(cog, access, origin="", dist=DIST, *, streets=True, quotes=None):
    service = Service(cog, access, origin, streets, quotes)
    app = web.Application(client_max_size=4096)
    app.cleanup_ctx.append(service.resources)
    app.on_shutdown.append(service.shutdown)
    app.on_response_prepare.append(headers)
    app.router.add_get("/api/config", service.config)
    app.router.add_post("/api/token", service.exchange)
    app.router.add_get("/api/photo/{token}", service.photo)
    app.router.add_get("/api/media/{token}", service.media)
    app.router.add_get(r"/api/map/{key}/{z:[0-9]{1,2}}/{x:[0-9]{1,6}}/{y:[0-9]{1,6}}.png", service.tile)
    app.router.add_get("/api/vo/names", service.voice_names)
    app.router.add_get(r"/api/vo/names/{slug:[a-z0-9_-]{1,32}}.mp3", service.voice_name_clip)
    app.router.add_get("/api/ws", service.socket)
    if dist:
        async def index(request):
            return web.FileResponse(dist / "index.html", headers={"Cache-Control": "no-cache"})

        app.router.add_get("/", index)
        app.router.add_static("/", dist)
    return app
