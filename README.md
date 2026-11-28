# cake-mode

**A Claude Code skill that makes everything in your three.js game secretly cake. Hit it, and it slices open.**

![Before: a sword clinks off a grey boulder. After: the boulder slices open into strawberry layer cake](examples/before-after.gif)

## Install

```bash
npx skills add Jasbenben/cake-mode
```

## Use

In your game's folder, start Claude Code and type:

```
/cake-mode
```

Claude finds your game's hit, attack and destroy events and wires in [`cake.js`](skills/cake-mode/cake.js). Your game looks exactly the same until something gets hit. Then:

- **It slices open** along the blow, right through the hit point, and both cut faces are capped.
  - A piece cut off the side slides about 0.2 m and tips over.
  - A piece cut off the top slides off and lands on the floor.
  - Pieces never float. Skinned characters are cut in their current pose.
- **The cut face is a cake cross-section**, all in a shader with no image files: layers of sponge with air bubbles, cream, a glossy jam band and a frosting rim round the edge of the cut.
- **The flavour depends on what you hit:**
  - rocks are strawberry with red jam;
  - trees are chocolate;
  - houses are vanilla with lemon curd;
  - enemies and bosses are red velvet with cream cheese frosting;
  - anything else gets a seeded pick, matcha included.
  You can change all of it in one flavour map.
- **Rubble becomes crumbs and sprinkles** that fall and settle (instanced, at most 300).
- **Every slice has game feel:** an 80 ms hit-stop, a 0.25 s slow-mo, and a soft knife-and-squish sound if your game has audio.

Claude records a before clip (the hit does nothing) and an after clip (it slices to cake), looks at both and shows you. Press **K** (or the key you chose) to toggle cake on and off. With cake off, the game is pixel-identical to the original.

On an Apple M4, cake adds under 0.4 ms a frame. A slice costs a few milliseconds once, hidden inside the hit-stop.

Not using three.js? Claude explains how to get the same effect in Unity, Unreal, Godot, Babylon.js, PlayCanvas or a 2D engine instead ([engines.md](skills/cake-mode/engines.md)).

| Before | After |
|---|---|
| ![before](examples/before.png) | ![after](examples/after.png) |

More from the same series: [clay-mode](https://github.com/Jasbenben/clay-mode) (stop-motion clay), [crayon-mode](https://github.com/Jasbenben/crayon-mode) (drawn by a five-year-old) and [knit-mode](https://github.com/Jasbenben/knit-mode) (knitted wool).
