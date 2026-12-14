"""Street detail for the Activity. Only relay visible XYZ tiles from one host."""
import asyncio
import time
from collections import OrderedDict
from dataclasses import dataclass

import aiohttp
from aiohttp import web

USER_AGENT = "MagnaTimeGuessr/1.0 (+https://github.com/gab-borges/magna-bot)"
MAX_TILE = 512 * 1024
CACHE_BYTES = 32 * 1024 * 1024
WEEK = 7 * 24 * 3600


@dataclass
class Tile:
    data: bytes
    expires: float
    etag: str | None


class StreetTiles:
    """Share cache and in-flight requests between all players, across rounds."""

    def __init__(self):
        self.cache = OrderedDict()
        self.size = 0
        self.pending = {}
        self.slots = asyncio.Semaphore(6)

    async def get(self, session, path, referer):
        cached = self.cache.get(path)
        if cached and cached.expires > time.monotonic():
            self.cache.move_to_end(path)
            return cached
        if path not in self.pending:
            if len(self.pending) >= 128:
                raise web.HTTPServiceUnavailable()
            task = asyncio.create_task(self.fetch(session, path, referer, cached))
            self.pending[path] = task
            task.add_done_callback(lambda _: self.pending.pop(path, None))
        try:
            return await asyncio.shield(self.pending[path])
        except (aiohttp.ClientError, TimeoutError):
            raise web.HTTPBadGateway() from None

    async def fetch(self, session, path, referer, cached):
        headers = {"User-Agent": USER_AGENT}
        if referer:
            headers["Referer"] = referer
        if cached and cached.etag:
            headers["If-None-Match"] = cached.etag
        async with self.slots, session.get(
            f"https://tile.openstreetmap.org/{path}.png", headers=headers,
            allow_redirects=False, timeout=aiohttp.ClientTimeout(total=6),
        ) as response:
            expires = time.monotonic() + WEEK
            if response.status == 304 and cached:
                cached.expires = expires
                return cached
            if response.status != 200 or response.content_type != "image/png":
                raise web.HTTPBadGateway()
            data = bytearray()
            async for chunk in response.content.iter_chunked(65536):
                data.extend(chunk)
                if len(data) > MAX_TILE:
                    raise web.HTTPBadGateway()
            tile = Tile(bytes(data), expires, response.headers.get("ETag"))
        previous = self.cache.pop(path, None)
        self.cache[path] = tile
        self.size += len(tile.data) - (len(previous.data) if previous else 0)
        while self.size > CACHE_BYTES or len(self.cache) > 2048:
            self.size -= len(self.cache.popitem(last=False)[1].data)
        return tile

    async def close(self):
        tasks = list(self.pending.values())
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
