from __future__ import annotations

import asyncio
import logging
import struct

from app.config import get_settings

logger = logging.getLogger("secupapper.clamav")


async def scan_bytes(data: bytes) -> str:
    """Scan payload via ClamAV TCP INSTREAM protocol when CLAMAV_HOST is configured."""
    s = get_settings()
    if not s.clamav_host:
        return "skipped_dev"
    try:
        reader, writer = await asyncio.wait_for(
            asyncio.open_connection(s.clamav_host, s.clamav_port),
            timeout=10,
        )
        writer.write(b"zINSTREAM\x00")
        chunk_size = 65536
        for offset in range(0, len(data), chunk_size):
            chunk = data[offset : offset + chunk_size]
            writer.write(struct.pack("!I", len(chunk)))
            writer.write(chunk)
        writer.write(struct.pack("!I", 0))
        await writer.drain()
        response = await asyncio.wait_for(reader.read(4096), timeout=60)
        writer.close()
        await writer.wait_closed()
        text = response.decode("utf-8", errors="replace").strip().rstrip("\x00")
        if text.endswith("OK"):
            return "clean"
        if "FOUND" in text:
            sig = text.split(":", 1)[-1].replace("FOUND", "").strip()
            return f"infected:{sig}"
        logger.warning("Unexpected ClamAV response: %s", text)
        return "error"
    except Exception as exc:
        logger.error("ClamAV scan failed: %s", exc)
        return "error"
