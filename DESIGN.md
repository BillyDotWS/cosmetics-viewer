# Design

## Direction

**The album.** A stamp collector's printed album, the kind with quadrille pages and a printed space for every stamp in the set. The catalogue is the album with every space filled. A player's vault is the same album with only their stamps mounted; the rest stay as printed outlines. The quadrille grid doubles as Minecraft's block grid, so the page reads as both.

What the metaphor carries, and what it does not:

| Album idea | In the product |
|---|---|
| Printed space for each stamp | One space per public cosmetic, in category order |
| Stamp in a black-backed mount | A cosmetic you own (or, in the catalogue, every cosmetic) |
| Empty printed outline | A cosmetic the player does not own yet |
| Catalogue entry | The detail panel: name, rarity, source, owners |
| Quantity issued | Owners, from the acquisition leaderboard total |
| Provenance | Acquisition order: who had it first |

The metaphor stops at layout and vocabulary of structure. Copy stays in plain player language (owners, not "quantity issued").

Raises taken from the declined challengers in the direction round:
- From the accretion-disk world: the 3D stage is held empty and quiet, labels sit around it, never on it.
- From the jacquard world: every number traces back to its source (an owner count opens the list of owners).
- From the woodblock world: the page grid never moves; owned items register into fixed spaces rather than reflowing.
- From the black-and-white datamatics world: colour is committed to one job. The page is achromatic; colour only comes from the cosmetics and their rarity.

## Tokens

Colour
- `--paper` #F7F8F5, cool album white
- `--grid` #DFE5E3, quadrille rule
- `--ink` #1C2321, printed text
- `--ink-soft` #55615D, secondary text (5.9:1 on paper)
- `--mount` #15191A, black mount backing
- `--outline` #B9C2BF, printed empty space

Rarity (the game's own chat colours, tuned for paper contrast)
- Common #5F6A66, Uncommon #087274, Rare #A13CAE, Legendary #A64800, Special #6E6400, Tracks #5F6A66 (each at least 5:1 on paper)

Type
- Schibsted Grotesk, one family, 400/500/700/800. Tabular figures for every count and date.
- Scale (rem): 0.8125, 0.875, 1, 1.25, 1.75, 2.75, 4.5. Display tracking −0.02em.

Space
- 8 px base. Quadrille cell 24 px; mounts and page margins snap to it.

## Rules

- No card grids with shadows. Items sit in mounts on paper; a mount is a flat black rectangle with a 1 px inner highlight, no drop shadow.
- No uppercase labels, no eyebrow text, no gradient text, no emoji.
- Motion: one moment. When a vault loads, owned items drop into their spaces row by row (transform + opacity, 180 ms each, staggered 12 ms). Everything else is instant or under 150 ms. Reduced motion: no stagger, no auto-rotate.
- 3D: one live WebGL view at a time (the detail panel). Album spaces use stills rendered once on the client and cached.
