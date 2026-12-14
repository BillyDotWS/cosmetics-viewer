# Mineplex cosmetics

A fan-made viewer for every cosmetic on the Mineplex Minecraft network: a 3D model of each one, how many players own it, who got it first, and any player's collection.

Live at **https://cosmetics.billy.ws**. Not run by or affiliated with Mineplex.

## What it does

- **Catalogue.** Every public cosmetic, laid out like a stamp album, with owner counts. Filter by rarity, sort by most or fewest owners.
- **Cosmetic pages.** A 3D model you can turn around, the in-game description, how to get it, and the full list of owners in the order they got it. Type a player name to see where they rank.
- **Vaults.** Any player's collection, with the spaces they haven't filled yet, their latest additions and their treasure chest openings. "This is my vault" remembers your name on this device.

## How it works

```
web/      Vite + React + three.js single-page app
server/   Hono on Node: holds the API key, caches, serves the app
data/     catalog.json, generated from the game's cosmetic enum
scripts/  extract_catalog.py, extract_visuals.py, fetch_assets.py
k8s/      Deployment on a home k3s cluster behind a Cloudflare tunnel
```

All player and ownership data comes from the [Mineplex Public API](https://api.mineplex.com). The browser never talks to it directly: the server adds the API key, caches responses, and refreshes the owner count for every cosmetic every 30 minutes, one request at a time.

The API has no list of cosmetics, so `data/catalog.json` is generated from the game's source (`scripts/extract_catalog.py`). Cosmetics that the game marks `@PublicHide` are left out, and they are filtered out of vaults too.

The 3D models are built in the browser from Minecraft's own assets: Bedrock entity geometry for mobs, extruded item sprites, block textures, player skins for heads and disguises, and the particle sprites for effects. `scripts/fetch_assets.py` downloads them from Mojang when the image is built. They are not stored in this repository.

## Running it locally

```sh
python scripts/fetch_assets.py           # Minecraft textures into web/public/mc
cd server && npm install
MINEPLEX_API_KEY=mpk_... PORT=8787 npx tsx src/index.ts
cd ../web && npm install && npm run dev   # proxies /api to :8787
```

You need your own Public API key.

## Deploying

Pushing to `main` builds the image to GHCR and rolls it out to the `cosmetics` namespace. The API key is a Kubernetes Secret (`cosmetics-env`), created by hand; see the comment at the top of `k8s/cosmetics.yaml`.

## Credits

Minecraft textures and models belong to Mojang and are used under the [Minecraft EULA](https://www.minecraft.net/en-us/eula). Cosmetic names, descriptions and data belong to Mineplex.
