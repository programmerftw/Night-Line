# Night Line

A downhill skate run through a rainy neon city, in the browser. One hill, about 80 seconds, from the plaza to the harbor: ollie the gaps, grind the ledges, race the ghost of your best run.

**Play it:** [https://night-line.ujjwalbalaji.workers.dev/](https://night-line.ujjwalbalaji.workers.dev/)

![Night Line](public/cover.jpg)

| | |
|---|---|
| ![Riding through the canyon](docs/canyon.jpg) | ![Boardslide on a rail](docs/grind.jpg) |
| ![Kickflip over the last gap](docs/gap.jpg) | ![Celebrating at the harbor](docs/finish.jpg) |

## Play it locally

You need [Node.js](https://nodejs.org) 20.19 or newer.

```sh
npm install
npm run dev
```

Open the address it prints, usually http://localhost:5173.

| Command | What it does |
|---|---|
| `npm run dev` | Development server with live reload |
| `npm run build` | Production build in `dist/` |
| `npm run preview` | Serve that build locally |
| `npm test` | Ride physics tests, no browser needed |

## Modes and scoring

- **Time Trial** — Race your best ghost from the plaza to the harbor. The clock starts on the first push. Checkpoint resets keep the clock running.
- **Trick Attack** — Aim for the highest score on the same descent. Each checkpoint banks your points. Resetting restores that bank, so replaying a section can't earn the same points twice. Your high score is separate from Time Trial times, splits and ghosts.

Hold the jump button to fill the ollie meter. Release when it turns white for maximum height. Link tricks before landing to multiply their points: a kickflip and a heelflip score `(100 + 120) × 2 = 440`. For a **perfect landing**, finish the flip, release any grab and land straight without a hard impact after at least 3 m in the air. That adds 100 points after the multiplier, for 540 in this example.

Finish a run to unlock achievements. Open **Achievements** from the main menu to check all six goals. After a crash, the game shows what went wrong and how to recover. Turn off **Camera shake & crash effects** to skip slow motion and the extra camera movement.

## Controls

| Where | Keyboard | Gamepad | What it does |
|---|---|---|---|
| Road | `W` or `↑` | Right trigger | Push, then tuck for speed |
| | `S` or `↓` | Left trigger | Powerslide to brake |
| | `A` `D` or `←` `→` | Left stick | Carve |
| | Hold `Space`, let go | Hold A, let go | Ollie; a longer hold goes higher |
| Air | Tap `Space` | A | Flip the board: kickflip, heelflip, pop shove-it, 360 flip, hardflip in turn |
| | Keep holding `Space` | Hold A | Grab |
| | `A` `D` | Left stick | Spin |
| Rail or ledge | `A` / `D` / `S` | Stick / left trigger | Boardslide / noseslide / 5-0 |
| | `S`+`A` / `S`+`D` | | Smith / crooked grind |
| Any time | Mouse, or two-finger swipe | Right stick | Look around |
| | `R` | Y | Back to the last checkpoint |
| | `Esc` | Start | Pause |
| | `F` | | Full screen |

Finish a flip before you land. Landed tricks score points and add speed. The first gap can be rolled; the other two need a jump. The right side of the road is open.

Ranks: gold under 74 seconds, silver under 80, bronze under 90.

## What it runs on

Any desktop browser with WebGL 2. **Automatic** graphics picks a level from the graphics chip and adapts while you ride; you can also choose one in Settings.

| Level | Meant for | Leaves out |
|---|---|---|
| Low | Integrated graphics, 8 GB of memory | Sun shadows, contact shadows, haze, wall weathering; half-size textures |
| Medium | Recent integrated graphics | Contact shadows |
| High | Apple M3 and up, M1 or M2 Pro and Max, gaming laptops | Nothing |
| Ultra | Fast desktop cards | Nothing; more pixels, longer view |

Tested so far, on an Apple M4 Pro: Chrome, and Safari's engine (WebKit), both at 60 frames per second. **Not yet tested:** Firefox, Windows, and real low-end hardware. Phones and tablets get a note asking for a keyboard or gamepad.

Graphics changes affect rendering immediately. If a preset requires different textures, use **Reload textures** in Settings to rebuild them, or wait until the next page load. Reloading ends an active run.

Settings, best time, splits, the ghost, Trick Attack high score and achievements stay in the browser's local storage. The game sends nothing anywhere and has no analytics.

## Put it online

The live game is at [https://night-line.ujjwalbalaji.workers.dev/](https://night-line.ujjwalbalaji.workers.dev/). It is hosted on Cloudflare Workers as a static site.

The build is a folder of static files with relative paths, so it works at the root of a site or in a sub-folder. It is about 30 MB, most of it models, textures and music.

1. `npm run build`
2. Upload the contents of `dist/`:
   - **Cloudflare Workers** or **Cloudflare Pages**: build command `npm run build`, output folder `dist`.
   - **itch.io**: zip the contents of `dist/`, create a project of kind *HTML*, upload the zip, tick *This file will be played in the browser*, and allow full screen.
   - **Netlify**: build command `npm run build`, output folder `dist`.
   - **GitHub Pages**: publish `dist/` with a Pages workflow.
3. For link previews, `og:image` in `index.html` must be a full address. It currently points at `https://night-line.ujjwalbalaji.workers.dev/cover.jpg`. If you host the game somewhere else, change that URL.

Serve it over HTTPS and with gzip or Brotli on, which most hosts do by default. That shrinks the scripts, including the physics engine, to about a quarter.

### Before you announce it

- [ ] Ride it on a Windows laptop with integrated graphics, and in Firefox
- [ ] Listen to the mix on speakers and headphones
- [ ] Try the trackpad look and `Esc` while riding
- [ ] Watch two people who have never seen it play a first run
- [ ] Choose a licence for your own code and add it as `LICENSE`

## How it is built

[three.js](https://threejs.org) for drawing, [Jolt](https://github.com/jrouwe/JoltPhysics.js) for the crash ragdoll, [Vite](https://vite.dev) for building. No framework and no backend.

| File | Job |
|---|---|
| `src/main.js` | Start-up, game loop, menu / play / pause / crash / finish |
| `src/route.js` | The one table that defines the course; also rails, ledges, ramps and checkpoints |
| `src/skate.js` | Ride physics at a fixed 120 steps per second: carving, jumps, tricks, grinds, scoring |
| `src/rider.js` | Her movement: springs and inverse kinematics, with motion capture on top |
| `src/human.js`, `src/motion.js` | The skeleton, and the motion-capture player |
| `src/fabric.js` | Simulated ponytail and tied shirt; soft tissue and rippling clothes |
| `src/crash.js` | Ragdoll in Jolt, with a simple fallback |
| `src/city.js`, `src/buildings.js`, `src/kit.js` | Street, houses and signs, baked into chunks with two levels of detail |
| `src/surface.js` | Weathered, wet walls lit by hundreds of neon signs |
| `src/look.js`, `src/temporal.js` | Graphics levels, lights, wet-road mirror, temporal upscaling, contact shadows, haze |
| `src/camera.js`, `src/input.js` | Chase camera and free look; keyboard, mouse, trackpad and gamepad |
| `src/ui.js`, `src/audio.js`, `src/ghost.js` | Menus and saved results; sound and music; the ghost |
| `src/results.js` | Mode-specific personal records and achievement rules |

**Change the course** by editing `ROWS` in `src/route.js`. Road, buildings, camera, checkpoints and tests all follow from it. Ramps and ledges are the short lists near the end of that file.

**Change the feel** with the constants at the top of `src/skate.js`, then run `npm test`: it checks that a full run still takes 70 to 90 seconds, that every rail and ledge can be ridden, and that no gap, rail end or button mash crashes a player unfairly.

The original brief is in `specs/PLAN.md`. Where the game departs from it, a comment in the code says why.

## Credits and licences

| What | Source | Licence |
|---|---|---|
| Rider model and motion capture | [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) | MIT, `public/rider-LICENSE.txt` |
| Building kit, street props, scanned materials | [Poly Haven](https://polyhaven.com) | CC0 |
| Ride music, "Drum and bass" | [bertsz, OpenGameArt](https://opengameart.org/content/drum-and-bass) | CC0 |
| Menu music, "Synthwave House Loop" | [Fupi, OpenGameArt](https://opengameart.org/content/synthwave-house-loop) | CC0 |
| Barlow typeface | [Jeremy Tribby](https://github.com/jpt/barlow) | OFL, `public/fonts/Barlow-OFL.txt` |
| three.js, Jolt Physics | their authors | MIT |

Shop names, adverts and brands in the city are invented.

Made with ❤️ by Ujjwal Balaji
