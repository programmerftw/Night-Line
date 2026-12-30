# Night Line one-shot spec

Shared build spec so everyone working on this repo stays on the same page.

## Goal

**Night Line.** Third-person skateboard descent through a neon hillside city at night. Target run time **70 to 90 seconds**. One course. Desktop keyboard.

A one-shot here means **one complete short game**: menu, full downhill run, crash/restart, finish screen. Visuals stay procedural and readable. Film-grade stone, 200k trees, and phone controls stay out.

Reference for *shape* only (route table, chase camera, short cinematic run): [Down the Wall](https://anstap-ride.pages.dev/). Do not copy its code, models, or Great Wall setting.

Build the game locally first. Deploy later.

## Controls

- **W** hold: push
- **S** hold: brake
- **A / D**: carve left / right
- **Space** hold then release: ollie. Longer hold, higher pop
- **R**: restart from last checkpoint
- **Esc**: pause
- Menu: Play, How to ride

No mouse look in v1. Camera stays behind the skater.

## Route

One table drives road, camera, checkpoints, rails, gaps, and stairs. Units are meters and degrees.

Each row: `[length, turnDeg, slope, kind, tag]`

- `kind`: `road` | `stairs` | `gap` | `rail` | `plaza`
- `slope`: rise over run. Negative is downhill
- `turnDeg`: heading change over the segment
- Road half-width: **3.4 m**, stairs **3.0 m**, plaza **8.0 m**
- Start height: **186 m**
- Finish when distance `s >= 1420`

Route rows, in order:

- 28, 0, 0.00, plaza, start
- 70, 0, -0.16, road, drop1
- 36, 18, -0.12, road, bendL1
- 42, 0, -0.28, stairs, stairs1
- 80, -32, -0.10, road, sweepR1
- 22, 0, 0.08, road, kicker1
- 9, 0, -0.18, gap, gap1
- 40, 0, -0.22, road, land1
- 64, 24, -0.08, rail, rail1
- 55, -40, -0.14, road, sweepL1
- 48, 0, -0.26, stairs, stairs2
- 26, 0, 0.10, road, kicker2
- 11, 0, -0.20, gap, gap2
- 44, 12, -0.18, road, land2
- 90, -18, -0.09, road, canyon
- 72, 8, -0.07, rail, rail2
- 50, 55, -0.11, road, hairpin
- 38, -20, -0.13, road, alley
- 24, 0, 0.09, road, kicker3
- 12, 0, -0.16, gap, gap3
- 58, 0, -0.15, road, land3
- 86, 14, -0.06, road, final
- 45, 0, 0.00, plaza, finish

Sum of lengths: **1420 m**.

Checkpoints at tags: `start`, `land1`, `land2`, `hairpin`. `R` returns to the last checkpoint passed, speed 0, upright, timer kept.

Sampling:

- Integrate heading, x, z, y from the table every **0.25 m**
- Smooth turn over 3 m and slope over 2.5 m, except gaps stay empty
- Stairs: 0.17 m rise, 0.34 m tread, deck follows the steps
- Gaps: no deck between gap start and end
- Rails: a 0.08 m wide bar, 0.42 m above deck, centered, 70% of the rail segment
- Kickers: last 8 m of a kicker road rise an extra 0.55 m

World dressing, generated from the same centerline:

- Left side: retaining wall and stacked hillside blocks
- Right side: drop to fog, distant towers, harbor glow
- Buildings as boxes with emissive window strips
- Lamps every 18 m
- 8 neon signs using canvas textures with invented names: NITE, LINE, VOLT, HARBOR, 3AM, RUSH, DECK, PULSE

## Skate physics

Custom sim, **not** Jolt, while riding. Fixed step **1/120 s**. Units meters, seconds, kilograms.

State: `s, t, x, y, z, heading, speed, vy, air, grind, charge, crashed`

Constants:

- gravity `9.81`
- push accel `5.8` while W and grounded and speed `< 11.5`
- downhill accel `gravity * -slope`
- roll drag `0.18`
- air drag `0.012 * speed^2`
- brake `9.5` while S
- max speed `26`
- carve rate `1.85 rad/s` at low speed, scales down to `1.05` at max speed
- lateral stick: keep `|t|` on deck; if the player carves into a wall, `t` clamps and speed `*= 0.92`
- off-deck: if `|t| > halfWidth + 0.15` and not grinding, start fall
- ollie charge min `0.12 s`, max `0.42 s`
- ollie pop `4.4` to `7.6 m/s` upward, mapped from charge
- coyote time `0.08 s` after leaving a kicker
- landing: snap to deck if `|vy| < 12` and board pitch is reasonable; else crash
- stairs: grounded speed loss `1.8 m/s^2` extra drag
- grind snap: grounded or just landed, `|t| < 0.38`, speed `> 5`, on a rail segment
- grind: lock `t` to 0, heading to route heading, speed `*= 0.998` per step, Space ollies off
- grind exit if speed `< 4.2`

Start: speed `0`, prompt `Hold W to push`. Timer starts on first push.

Finish: cross plaza tag `finish` with speed `> 1`. Show time, best time, Ride again.

## Crash and ragdoll

Crash if any of:

- landing `|vy| >= 12`
- hit a gap lip with speed `< 7` and no ollie
- fall off the deck
- slam a wall at `|speed| > 16` while `|t|` is at the edge

On crash:

- freeze skate sim
- spawn a simple 8-body ragdoll in Jolt: hips, chest, head, 2 upper legs, 2 lower legs, board as a loose box
- follow ragdoll with camera for up to 2.4 s
- show `R to last checkpoint`
- `R` rebuilds the rider at the checkpoint

If Jolt WASM fails to load, still crash: freeze, drop the rider 1.2 m, show the same `R` prompt. The run stays playable.

Jolt is crash-only. Riding stays on the custom sim so ollies and grinds stay tunable.

## Camera

- Chase: 4.4 m behind, 1.85 m above, look 9 m ahead along heading
- FOV `68`
- Position lerp `1 - exp(-8 * dt)`
- Speed widen: FOV up to `76` at max speed
- Air: camera holds last grounded height for 0.12 s, then follows
- Crash: 6.5 m back, look at hips
- Pause: freeze camera

## Look

Night, readable, procedural.

- Sky: deep navy to magenta horizon, no HDRI file
- Fog: near 40 m, far 220 m, color `#1a1430`
- Key light: cool moon `#9bb6ff`, intensity 0.55
- Fill: warm sodium lamps, point lights, max 8 nearest lamps active
- Road: dark asphalt `#1b1e27`, slightly lighter center, wet highlight as a cheap specular boost
- Neon: emissive cyan `#3cf0ff` and magenta `#ff3cac`
- Valley: dark plane, a few distant emissive towers, no full city sim
- Skater: capsule torso, sphere head, box limbs, simple lean and crouch. Board: box deck, 4 cylinder wheels
- Pose: push bob, carve lean up to 18 deg, ollie tuck, grind upright

No external 3D models required for the one-shot.

## Audio

Web Audio, generated, no sound files.

- Wheel loop: filtered noise, volume and pitch follow speed, silent in air
- Wind: noise, rises with speed
- Push: short pulse on each push cycle
- Ollie / land / grind start / crash: short noise and sine hits
- Finish: two-note sting
- Master volume default `0.7`, mute in pause

Audio starts on Play, because browsers block autoplay.

## UI

- Title: NIGHT LINE
- Play
- How to ride: the control list above
- HUD: timer `0:00.0`, speed `km/h`, checkpoint flash
- Pause: Resume, Restart run, How to ride
- Crash: `R to last checkpoint`
- Finish: time, best time, Ride again
- Best time in `localStorage` key `nightline.best`

## Files

Create these in the repo root:

- `package.json`: Vite, three, jolt-physics
- `vite.config.js`
- `index.html`
- `src/main.js`: boot, renderer, loop, state machine `menu | play | pause | crash | finish`
- `src/input.js`
- `src/route.js`: table, sampling, checkpoints, rails, gaps
- `src/city.js`: road, walls, buildings, lamps, signs, valley
- `src/skate.js`: ride sim
- `src/rider.js`: procedural skater and board
- `src/crash.js`: Jolt ragdoll with fallback
- `src/camera.js`
- `src/look.js`: sky, fog, lights
- `src/audio.js`
- `src/ui.js`
- `src/style.css`

`npm install` then `npm run dev`. Production: `npm run build`.

## Quality

- Pixel ratio `min(devicePixelRatio, 1.5)`
- Cap lamp lights at 8
- Fog hides far towers
- Target 60 fps on a normal laptop at 1440p-or-less
- If WebGL2 is missing, show a short message and stop

## Done checks

The one-shot is complete only when all of these pass in the browser:

1. `npm run dev` opens the menu
2. Play starts on the hilltop plaza
3. Hold W to reach the first stairs without leaving the road
4. Ollie gap1 and land on the deck
5. Grind rail1, then ollie off
6. A forced crash shows ragdoll or fallback, R returns to the last checkpoint
7. Finish plaza shows time and stores a best time
8. Pause, resume, and Ride again work
9. Full run is possible in about 70 to 90 seconds
10. No copied Down the Wall assets, names, or UI

## Out of scope

- Phone / touch
- Multiplayer
- Combo scoring
- Gamepad
- Custom GLB characters
- Deploy, unless asked after the local game works
- Brick by Brick style marketing site

## Build order

1. Scaffold Vite + three.js app with menu, pause, input, and fixed-timestep loop
2. Implement the 1.42 km route table, deck sampling, greybox city, and chase camera
3. Implement push, carve, brake, ollie, land, stairs, gaps, and rail grind with the spec numbers
4. Add crash rules, Jolt ragdoll, valley fall, and R-to-checkpoint recovery
5. Add night lighting, neon city look, procedural skater/board, Web Audio, HUD, finish screen
6. Add quality presets, then play the full run in the browser against the done checks
