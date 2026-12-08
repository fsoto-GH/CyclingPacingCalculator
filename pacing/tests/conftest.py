"""Test setup: an in-memory SQLite database, so importing routes needs no server."""
import os

os.environ.setdefault("IS_LOCAL", "true")
os.environ.setdefault("DATABASE_URL_LOCAL", "sqlite:///:memory:")
