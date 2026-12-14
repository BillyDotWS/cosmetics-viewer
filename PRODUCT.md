<!-- impeccable:product-schema 1 -->
# Product

Mineplex Cosmetics: a public catalog of every cosmetic on the Mineplex Minecraft network, how many players own each one, who got it first, and what any player has in their vault.

Inferred from the owner's brief (no interview round ran; the brief was explicit and the owner asked for unattended work). Facts marked *(inferred)* should be confirmed.

## Platform

web

## Stack

Vite + React + TypeScript single-page app, three.js for the 3D viewer, a small Node (Hono) server that holds the Mineplex Public API key, caches responses and serves the built app. One container on the owner's home k3s cluster behind a Cloudflare tunnel at cosmetics.billy.ws.

## Users

Mineplex players. Mostly teenagers and young adults who play daily, open treasure chests, and care about collecting *(inferred)*. They arrive from Discord links, the forums, or a friend's message, often on a phone, often mid-session with the game open on another screen.

## Product Purpose

- Browse every public cosmetic by category and rarity, with a rotatable 3D view of each one.
- See how many players own a cosmetic (rarity in the wild, not only the chest rarity tier).
- See the acquisition order: who earned it first, second, third, and where any player ranks.
- Open any player's vault: everything they own, when they got it, what they have equipped, their recent chest opens.

## Positioning

Fan-made viewer that reads the official Mineplex Public API. Not an official Mineplex product; it says so in the footer.

## Operating Context

Look-ups are short: type a name, scan a vault, share a link. Browsing the catalog is the longer, slower session. Links to a player or a cosmetic must be shareable and load straight into that view.

## Capabilities and Constraints

- Public API (api.mineplex.com, X-API-Key) gives: player metadata by name or UUID; a player's cosmetic inventory (paged, 200 max); per-cosmetic acquisition order (rank 1 = earliest, `totalEntries` = all-time owners); a player's rank for one cosmetic; a player's chest opens with rewards.
- The API has no catalog endpoint. The catalog (names, categories, rarities, sets, sources) is extracted from the game's shared `Cosmetic` enum at build time; cosmetics marked `@PublicHide` are not shown.
- Owner counts need one request per cosmetic, so they are refreshed in the background and cached, never fetched per page view.
- Acquisition lists return UUIDs; names are resolved per player and cached.
- Minecraft textures are downloaded from Mojang's client jar at image build time, never committed to the repo.

## Brand Commitments

- Must read as made by a person who plays the game, not as a template.
- Must not imitate Mineplex's own branding or claim to be official.

## Evidence on Hand

Live API data: ~750 cosmetics, owner counts in the tens of thousands for common items (e.g. TNT gadget: 34,550 owners as of 2026-12-13).

## Product Principles

- The cosmetic is the hero; chrome recedes.
- Every number shown comes from the API or the game code, never invented.
- A player name is always shown as a name, never a raw UUID.

## Accessibility & Inclusion

WCAG AA contrast, keyboard navigable catalog and viewer, reduced-motion respected (3D auto-rotate stops), usable on a 360 px phone.
