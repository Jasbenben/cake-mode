---
name: cake-mode
description: Makes everything in a three.js game secretly cake. The outside of the game stays exactly as it is, but anything that gets hit slices open along the blow to show a cake cross-section (sponge with air bubbles, cream, jam and a frosting rim, all procedural), with flavours by object type, crumbs and sprinkles instead of rubble, a hit-stop and slow-mo on every slice, a soft knife-and-squish sound and a key to toggle it. Use when the user types /cake-mode or asks to make things in their game slice open, turn into cake or be "secretly cake". For other engines (Unity, Godot, Unreal, Babylon, PlayCanvas) it explains how to get the same effect.
argument-hint: "[toggle key, default K]"
---

# cake-mode

The joke: the game looks exactly the same until you hit something, and then it turns out to be cake.
Never change how anything looks before it is hit, and never change game rules, damage, physics, collisions or input. Cake is cosmetic.

The engine is [cake.js](cake.js) next to this file (three.js r150 or newer; it imports only `three`). What it does:

- **Slice on hit.** `cake.hit(object, { point, direction, blade })` cuts the object along a plane through the hit point. The plane holds the blade and the direction it travels, like a real knife (with no blade given, it holds the travel direction and the camera's view). Both cut faces are capped. Skinned meshes are cut in their current pose.
- **The cut piece moves, and nothing floats.**
  - A piece cut off the side slides about 0.2 m away and tips over on its outer bottom edge, so its cut face turns up.
  - A piece cut off the top slides down the cut, tips over the edge and lands on the floor, leaving the whole cake face showing.
  - Cuts are never flatter than 35° (`minSlope`), so the layers always cross the cut and show as stripes.
  - The rest stays inside the game's own object, so it keeps animating and colliding as before.
  - `reach` limits a cut to nearby parts, so slicing a dragon's tail tip leaves the dragon whole.
- **Limits.** At most 4 slices a second. Meshes over `maxTriangles` (20 000) are cut as a box-shaped stand-in. Open meshes (no inside) are capped with the outline's convex hull.
- **Cross-section shader.** Drawn in the object's own space, with no image files:
  - horizontal layers of sponge with Worley-noise air bubbles;
  - cream bands and a glossy jam band, which soaks slightly into the sponge;
  - a frosting rim 3–6% of the cut's width round its edge.
  Layers line up across every part of an object and stay put when a piece is cut again.
- **Flavours.** By object type, with a seeded fallback:
  - rocks: strawberry (pink sponge, red jam);
  - trees and wood: chocolate;
  - houses: vanilla with lemon curd;
  - enemies and bosses: red velvet with cream cheese frosting;
  - matcha with red bean also turns up in the fallback.
  You can change all of it in one `flavourMap` option.
- **Crumbs and sprinkles.** Instanced, at most 300, falling and settling on the floor. `cake.burst()` replaces rubble and debris.
- **Game feel.** An 80 ms hit-stop and a 0.25 s slow-mo on every slice (`cake.update(dt)` returns the slowed game time). There is also a soft knife-and-squish sound, made with WebAudio. The cake shader is compiled in `enable()`, so the first slice doesn't stutter.

`$ARGUMENTS` may name the toggle key (for example `C` or `F3`). Default: `K`.

## 0. Check the engine

Look at `package.json`, imports and project files.

- **three.js** (including React Three Fiber, Threlte or TresJS on top of three): continue below.
- **Anything else** (Unity, Godot, Unreal, Babylon.js, PlayCanvas, Bevy, a 2D engine): do not edit code. Read [engines.md](engines.md) and give the user the recipe for their engine, adapted to what you see in their project. Then stop.

## 1. Read the game first

Find and note:

1. Where `WebGLRenderer`, `Scene` and the main camera are created, and the main loop with its delta time.
2. **Every hit, attack and destroy event.** Melee swings, projectiles landing, punches, a "takeDamage" or "onHit" function, collision callbacks, raycasts for attacks, and "destroy" or "die" functions. For each one, note what you can get at that moment:
   - the object that was hit (its root group, not a tiny child mesh);
   - the world hit point;
   - the direction the weapon or projectile was moving;
   - for blades, the direction along the blade.
   Hit tests that only return a distance can usually give a point: raycast from the attacker toward the target.
3. How objects are named or grouped (mesh names, parent groups, factory functions, GLTF node names), so the flavour map can recognise rocks, trees, buildings and enemies.
4. Rubble, debris, dust or chunks that fly out of things. These become crumbs.
5. A physics engine (cannon-es, rapier, ammo, oimo) and a sound system (`THREE.AudioListener`, Howler, raw WebAudio).
6. Which keys the game uses. The toggle key must be free; if `K` is taken, pick a free one and tell the user.
7. The world scale and floor height. A character should be about 1.5–2 units tall. If it isn't, set `worldScale` (metres per unit). The floor height goes in `ground`, or `groundAt(x, z)` for uneven terrain.

If the game has **no** hit events at all (a walking sim, a viewer), add the smallest possible one: a click raycast that calls `cake.hit` with the camera's right vector as the direction. Tell the user you added it.

## 2. Record the "before"

Use [scripts/shoot.mjs](scripts/shoot.mjs). It opens the game in headless Chrome on a virtual clock. The game advances exactly the time you ask for, and `Math.random` is seeded, so before and after match frame for frame.

```bash
# once, if Playwright is missing (it uses the installed Google Chrome when there is one):
npm i -D playwright            # and, only if Chrome is not installed: npx playwright install chromium
# start the dev server in the background on a free port (e.g. npx vite --port 5400 --strictPort), then:
mkdir -p cake-shots
node "${CLAUDE_SKILL_DIR}/scripts/shoot.mjs" --url "http://localhost:PORT/" --gif cake-shots/before.gif --t 0.3 --seconds 4 --sheet cake-shots/before-sheet.png
node "${CLAUDE_SKILL_DIR}/scripts/shoot.mjs" --url "http://localhost:PORT/" --out cake-shots/before.png --t 1.2
```

**The before must show something getting hit and nothing happening:** a sword clinking off a boulder, a bullet hitting a wall.
- **Pick the still times.** Find when the first hit lands. The sheet's frames are about a third of a second apart, so log it instead: `--eval "if(!window.__h&&game.hero.struck){window.__h=1;console.warn('hit at',performance.now()/1000)}"` (adapt to the game).
  - Take before.png at the moment of contact (the weapon against the target).
  - Take after.png about 0.8 s later, once hit-stop, slow-mo and the slide (about 0.9 s together) have finished.
  - The GIFs show the whole thing either way.
- **Timing drift.** Before and after match frame for frame only until the first slice. Each slice pauses game time by about 0.25 s (hit-stop plus slow-mo), so later events shift. Compare the first hit.
- **Driving the game.** Use whatever it offers: a demo mode or URL flag, or `--keys "0.2:KeyW:down,0.6:KeyW:up,0.8:KeyJ"` to walk up to a rock and attack.
- **Camera.** If the game's camera can't see the target well (at phone size the cut should be at least a fifth of the frame), use `--eval` to place it after every frame: `--eval "game.camera.position.set(6,2.6,2); game.camera.lookAt(3,0.8,4); game.renderer.render(game.scene, game.camera)"`. This needs the game to expose its objects, for example on `window.game`. If it doesn't, add that one line and tell the user.
- **Flags.** Combine URL flags with `&` (e.g. `?demo&capture&cake=0`).
- **Errors.** The script prints page errors, console errors and warnings (WebGL ones included) and failed requests. Their absence means a clean run.
- **Look.** Look at the contact sheet and the still yourself.

## 3. Install

Copy `"${CLAUDE_SKILL_DIR}/cake.js"` into the project's source folder, e.g. `src/cake.js`.

## 4. Wire it up

```js
import { CakeMode } from './cake.js';

const cake = new CakeMode(renderer, scene, camera, {
  ground: 0,                       // floor height for crumbs (or groundAt: (x, z) => y)
});
if (new URLSearchParams(location.search).get('cake') !== '0') cake.enable();
cake.bindKey('KeyK');              // the toggle key

// main loop: cake.update returns the game's delta time with hit-stop and slow-mo applied.
// Feed it to gameplay, animation and particles. Keep UI and camera smoothing on the raw dt if you like.
const gameDt = cake.update(dt);
```

For every hit event from step 1, keep everything the game already does (damage, sound, knockback, score) and add the slice:

```js
// in the hit handler, with the root object that was hit:
const slice = cake.hit(target, { point: hitPoint, direction: weaponTravelDir, blade: bladeDir });
if (slice) {
  // optional: skip the old "bounced off" effect, because it sliced instead
}
```

Some details:
- **Which object to pass.** Pass the object the player thinks of as one thing: the whole tree group, the rock, the enemy's root. For big characters and bosses, use `reach` so a hit only cuts what is near it: `cake.opts.reach = 1.2` (metres) before the call, then set it back. A tail tip is sliced off and the boss keeps walking.
- **Missing point or direction.** If the event has no hit point, `cake.hit` uses the object's centre; with no direction it cuts sideways.
- **Reach.** With a `reach` limit, a part is cut only if it is near the hit and not much bigger than the reach. A dragon's leg comes off, but not its whole belly.
- **Direction.** For a sideways sword swing, `direction` is the blade's travel at impact and `blade` points along the sword: the cut follows the swing. For projectiles, pass the projectile's velocity and no blade.
- **Destroy events.** When something dies or breaks, call `cake.hit` with full reach, or `cake.burst(point, { flavour: cake.flavourOf(obj), count: 40 })` for crumbs only.
- **Cut pieces.** Each `slice.piece` is a new `Group` in the same parent, carrying the original's `userData`. If the game finds targets by traversing the scene and checking `userData`, the pieces can be hit again. If it keeps its own list, add `slice.piece` to it in `onSlice`.
- **Physics.** If the game has a physics engine, add a body for each `slice.piece` in `onSlice` (`new CakeMode(..., { onSlice })`). Use a convex hull or box from `new THREE.Box3().setFromObject(slice.piece)`, starting velocity `slice.velocity`. Then stop cake animating it: `cake.pieces = cake.pieces.filter(p => p.piece !== slice.piece)`, and copy the body's transform to the piece every frame.
- **Sound.** If the game has a `THREE.AudioListener` on the camera, cake plays its knife-and-squish through it automatically. For Howler or another system, pass `sound: (slice) => sfx.play('slice')` and make that sound a soft swish plus a squelch. With no sound system at all, leave the default (`'auto'`), which stays silent.
- **Toggle off.** `cake.disable()` restores every object exactly and removes pieces and crumbs. With cake off, hits must behave exactly like the original game.

## 5. Flavours

The default map, matched against the object's name and its parents' names:

| Object | Flavour |
|---|---|
| rock, boulder, stone, cliff, crystal | `strawberry`: pink sponge, red jam with seeds, pink frosting |
| tree, trunk, leaves, wood, fence, crate, barrel, cactus | `chocolate`: dark sponge, ganache, milk-chocolate cream |
| house, wall, roof, door, tower, castle, lamp | `vanilla`: golden sponge, lemon curd, white frosting |
| enemy, boss, dragon, monster, goblin, slime… | `redVelvet`: red sponge, cream cheese bands and frosting |
| anything else | a seeded pick that always gives the same object the same flavour, including `matcha` (green sponge, red bean) |

Adapt it to the game's names in one place:

```js
import { CakeMode, DEFAULT_FLAVOUR_MAP } from './cake.js';
const cake = new CakeMode(renderer, scene, camera, {
  flavourMap: [[/asteroid|meteor/i, 'chocolate'], [/crate/i, 'matcha'], ...DEFAULT_FLAVOUR_MAP],
  // flavours: { lemon: { sponge: '#f6e08a', crumb: '#d9b850', cream: '#fff8e0', jam: '#f2c200', seeds: false, frosting: '#fffbe8', sprinkles: ['#ffffff', '#ffd23f'] } },
});
```

Or tag single objects: `obj.userData.cakeFlavour = 'matcha'`.

## 6. Crumbs instead of rubble

Swap every debris, rubble, chunk or dust spawn you found. Keep its trigger, sound and camera shake, and put crumbs in place of the pieces:

```js
if (cake.enabled) cake.burst(position, { flavour: 'vanilla', count: 30, sprinkles: 0.4, size: 0.14, speed: 1 });
else spawnRubble(position);          // the original
```

`size` is a crumb's size in metres (default 0.14). Match it to the debris it replaces: if the rubble chunks were 0.4 m, use about 0.25 so they still read at phone size. `speed` scales how far they fly (default 1).

Flashes, fire and smoke can stay as they are. Only solid debris becomes cake.

## 7. Record the "after" and look at it

Run exactly the same commands as step 2, with the same `--t`, `--keys` and `--eval`, writing `after.gif`, `after-sheet.png` and `after.png`. Then look at the after sheet and still yourself, at phone size:

- **The hit object visibly opens, showing cake.** You should see layered sponge with bubbles, cream and a jam band, with a frosting edge.
- **Seeing the cut face.** You should see a striped face (sponge, cream, jam, two or three repeats) with a frosting edge, plus the cut-off piece lying beside it.
  - A piece cut off the top slides off sideways (as seen from the camera), away from whoever swung (the `blade` direction points from them to the target). It slides about 85% of the cut's width, so the face is left uncovered. If it still lands where it hides the cut, move the capture camera.
  - Once cake is installed, re-shoot the before with `?cake=0` and the same camera: with cake off the game is pixel-identical to the original.
  - `separation` sets how far a piece cut off the side moves.
- **Flavour.** It should fit the object (a rock is pink strawberry, a tree is chocolate).
- **Pieces.** The cut piece ends on the floor (or tipped against the rest), never floating. Crumbs and sprinkles fall and settle on the floor, not under it or floating. If the floor isn't at y = 0, set `ground` or `groundAt`.
- **Feel.** The hit-stop and slow-mo read as weight, not lag.
- **Off means off.** Pressing the toggle key puts everything back, and with cake off, hits behave exactly like the original game.
- **Errors.** None in the script's output.
- **Speed.** Measure `node "${CLAUDE_SKILL_DIR}/scripts/shoot.mjs" --url "http://localhost:PORT/?cake=0" --perf 6` and then the same with cake on.
  - `--perf` ignores `--keys` and `--eval`, so to measure *while slicing*, both runs need the same self-playing demo that attacks (add a URL flag that auto-swings if the game has none).
  - A slice costs about 2–14 ms (hidden inside the 80 ms hit-stop). `enable()` warms the shaders up with one extra frame, so the first slice doesn't stall. In between, cake costs well under 1 ms a frame.

If anything is off, fix it and shoot again. Show the user both stills and both GIFs, and tell them the toggle key.

## Options

| Option | Default | What it does |
|---|---|---|
| `flavourMap` | rocks/trees/houses/enemies | `[RegExp, flavour][]`, matched against names up the parent chain |
| `flavours` | 5 built in | add or override flavours (sRGB hex colours) |
| `separation` / `tilt` | 0.2 m / 0.45 rad | a side piece slides this far and tips over this much |
| `topple` / `toppleAngle` | true / 1.15 rad | a top piece slides off, tips over the edge and lands on the floor |
| `minSlope` | 35° | cuts are never flatter than this, so the layers show |
| `slideTime` | 0.55 s | how long the move takes |
| `fall` | true | pieces drop onto the floor; set false if your physics engine takes over |
| `reach` | Infinity | metres from the hit; parts further away are not cut |
| `faceCamera` | 0 | turns the cut toward the camera (0 = the blade's own plane) |
| `precompile` | true | compile the cake shader in `enable()` |
| `maxSlicesPerSecond` | 4 | rate limit |
| `maxTriangles` | 20000 | above this a mesh is cut as a box-shaped proxy |
| `hitStop` / `slowMo` / `slowMoTime` / `slowMoScale` | 0.08 s / true / 0.25 s / 0.3 | game feel |
| `crumbs` / `maxCrumbs` / `crumbsPerSlice` / `sprinklesPerSlice` / `crumbLife` / `crumbScale` | true / 300 / 28 / 18 / 8 s / 1 | crumbs (crumbs fall to `ground`, not onto other objects) |
| `gravity` | 9.8 | for crumbs |
| `fallbackFlavours` | all five | flavours picked (seeded) for objects the map doesn't match |
| `ground` / `groundAt` | 0 / null | floor height for crumbs |
| `sound` / `volume` / `audioContext` | 'auto' / 0.5 / null | slice sound |
| `worldScale` | 1 | metres per world unit |
| `clock` | null | `() => seconds`; makes cake a pure function of that clock (video renders) |
| `onSlice` | null | `(slice) => {}` after each cut |
