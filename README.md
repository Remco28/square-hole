# Square Hole

A browser recreation of the shape sorter joke. Two square panels: a mirror of your
own webcam on one side, a real physics toy on the other. Six red blocks, six holes,
and every piece also fits through the square hole — if you turn it the right way.

Get all six into the pail and admire your work. The pieces start scattered at
random across the front of the table, in reach; `Reset` scatters them afresh
and puts the view back where it started. The original that started
it all is <a href="https://www.youtube.com/shorts/dmohsez6fck">here</a>.

Everything runs in the browser. There is no backend, no API key, and no build-time
asset pipeline: the lid, the pail, and the pieces are all generated in code, and
the meshes you see are the colliders the physics uses.

```bash
npm install
npm run dev      # http://127.0.0.1:5174
npm test         # geometry invariants + headless physics drops
npm run build    # static output in dist/
```

The camera needs a secure context: `localhost` counts, and so does any HTTPS host.
If you deny the camera the puzzle still works, you just lose the mirror.

## Controls

| Action | How |
|---|---|
| Carry a piece | Press it and drag; its outline on the lid shows where it will land |
| Drop it | Let go |
| Rotate a block | While dragging: twist with a second finger; desktop: `Q` / `E`, `←` / `→`, or mouse wheel |
| Turn around the pail | the two round-arrow buttons, top left |
| Put everything back | `Reset` (a new random scatter, and the starting view) |
| Record both panels | `Record` (records to a downloadable file when you stop) |

There is no auto-show at the end of a round: when the sixth piece is in, the
game just sits there looking pleased with itself until you hit `Reset`.

A carried piece rides flat, the way a hand holds a block, so the puzzle is about
rotation and placement rather than about fighting a wobbling box. It floats a
little above the spot you point at, and its outline is drawn on the lid below
it: the spot you point at is the spot it lands on. Releasing is the
drop: gravity and collision decide whether it goes through the hole, and nothing
ever helps it along.

## How it is put together

- **Vite + TypeScript + three.js + Rapier.** Same shape as `~/Dev/crokinole`.
- **The geometry is the single source of truth** (`src/geometry/profiles.ts`).
  Editing a shape there moves its mesh and its collider together, because
  both are built from the same outline. That is what lets the fit tests
  mean something about what happens on screen.
- **The joke is geometry, not scripting.** `tests/fit.test.ts` proves analytically
  that every silhouette can be turned into the square hole, that the square can be
  turned into nothing else, and how much clearance each fit has. `tests/drop.test.ts`
  then drops real pieces at real holes in a headless Rapier world and checks they
  end up inside the pail.

Two scripts drive the real page in a real browser, for the things a headless test
cannot see. Needs `npm run dev` running:

```bash
agent-browser open http://127.0.0.1:5174/
agent-browser eval "$(cat tests/probe.mjs)"   # grab, carry, rotate, drop a piece
```

See `PLAN.md` for the design, the bugs that were worth the digging, and the sound
decision that is still open.

## Static hosting

Live site: [squarehole.teamremco.org](https://squarehole.teamremco.org)

`npm run build` creates `dist/`. Vite uses relative asset URLs (`base: './'`),
so a repository subdirectory or a custom domain both work. There is no server
runtime. Camera and microphone access require HTTPS (or localhost), and all
media stays in the browser.

GitHub Pages is built from `master` by `.github/workflows/pages.yml`. After the
first push, in the GitHub repo:

1. **Settings → Pages → Source:** GitHub Actions
2. **Custom domain:** `squarehole.teamremco.org`
3. **DNS:** CNAME `squarehole` → `remco28.github.io`

GitHub ignores a committed `CNAME` when Pages is served from Actions; the
`public/CNAME` file is still copied into `dist/` as a record of the intended
host. Enforce HTTPS once the domain shows as verified.

The toy is modelled on the one in the original video: a white tub with a
printed label and a strap handle lying on grey carpet, a raised-rim lid whose
recessed panel carries the six holes in the same layout (square and semicircle
at the back; circle, rectangle and triangle across the middle; the arch at the
front), and red painted blocks. The video's semicircle and arch go into the
square hole on their edge; here pieces are only turned flat, so those two are
scaled down until their flat silhouette fits.

Pickup uses a kinematic hand so a rejected piece can always be lifted out;
release restores gravity and physical collisions. The 120 mm interior leaves
room for all six blocks beneath one hole, including a stack. Regression tests
drop complete rounds in 60 of the 720 possible orders, with every piece going
in first ten times.

## Recorded output

Recording renders both panels into one fixed 2:1 canvas, so a phone recording the
stacked layout still gets a normal side-by-side video. Audio is the room mic
mixed with the synthesised clatter, so the reaction and the pieces landing both
make it into the file. Deny the mic and the video is still recorded, just
quieter.

## License

Copyright Team Remco (https://teamremco.org).

Free to use, and free to build on for your own use. You may use, copy and change this for personal, educational and other noncommercial purposes under the [PolyForm Noncommercial License 1.0.0](LICENSE.md).

Commercial use needs permission. If you'd like to use this commercially, email [support@teamremco.org](mailto:support@teamremco.org) and we can talk.

Third-party libraries keep their own licenses.
