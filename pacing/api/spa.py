"""Serves the built frontend, falling back to index.html for app routes."""
import os

from fastapi import FastAPI
from fastapi.responses import FileResponse, PlainTextResponse


def resolve_static_file(static_dir: str, path: str) -> str | None:
    """The file a URL path names, or None if there is none inside static_dir.

    The path comes from the request, so it can hold "..", an absolute path or a
    null byte. Links are resolved before checking that it's still inside.
    """
    root = os.path.realpath(static_dir)
    try:
        candidate = os.path.realpath(os.path.join(root, path))
        inside = os.path.commonpath([root, candidate]) == root
    except ValueError:  # a null byte, or another drive on Windows
        return None
    return candidate if inside and os.path.isfile(candidate) else None


def add_spa_fallback(app: FastAPI, static_dir: str) -> None:
    """Adds the catch-all route. Call it last: it matches every GET path."""
    root = os.path.realpath(static_dir)
    assets_prefix = os.path.join(root, "assets", "")
    service_worker = os.path.join(root, "sw.js")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        file_path = resolve_static_file(static_dir, full_path)
        if file_path:
            response = FileResponse(file_path)
            # Hashed assets (JS/CSS) can be cached indefinitely
            if file_path.startswith(assets_prefix):
                response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
            # The service worker's name never changes, so check for a new one
            # every time: it decides which build an installed site runs.
            elif file_path == service_worker:
                response.headers["Cache-Control"] = "no-cache"
            return response
        # A missing script must fail. Answering with index.html would let a
        # service worker store the page as if it were the script.
        if full_path == "sw.js" or full_path.startswith("assets/"):
            return PlainTextResponse(
                "Not found", status_code=404, headers={"Cache-Control": "no-store"}
            )
        # SPA fallback — always return index.html uncached so the browser
        # picks up new builds immediately
        response = FileResponse(os.path.join(static_dir, "index.html"))
        response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
        return response
