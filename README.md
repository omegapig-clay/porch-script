# Porch Script

A lightweight table-read roleplay script app with two ways to run:

1. **Browser-Only Edition (GitHub Pages / `docs/`):** Runs 100% client-side in your browser. All settings, API keys, and saved episodes stay strictly inside your browser's `localStorage` (with JSON Export/Import backup support) and call the Gemini Interactions API directly with `store: false`.
2. **Local Python Edition (`app/`):** FastAPI server storing episodes locally in `data/scenes.json`.

## Running Locally (Optional Python Server)

```bash
cp .env.example .env
uv run uvicorn app.main:app --reload --port 8000
```
