"""Entrée ASGI."""
from fastapi.staticfiles import StaticFiles
from core import app, database, now
import commercial
import collection

app.mount("/", StaticFiles(directory="static", html=True))
