# Square Hole — every shape fits

Location: `~/Dev/square-hole` · Frontend-only SPA · No backend · No build step for assets.

## September 18 polish follow-up

- Pail interior is now 120 mm deep: five 18 mm pieces could stack beyond the old
  70 mm interior. Full-round regressions cover all 120 piece orders and require
  the entire stack to clear the underside of the lid.
- Triangle and house outlines (and their matching holes) turned 180°.
- Lid has an integrated rounded edge instead of an overlapping rim mesh, with
  a smooth material and a tighter camera depth range.
- Softer, shorter PCF shadows, a higher camera, and a wider spawn ring keep all
  five pieces visible around the deeper pail.
- Carry lift is 20 mm and the hole lead-in is 5 mm deep for gentler seating.

## November 29: matching the original video

The toy now follows the one in the Short it is credited to:

- **Six pieces, six holes**, laid out like the video's lid: square and
  semicircle along the back, circle, rectangle and triangle across the middle,
  the arch (a bridge block) at the front. The house is gone; it was never in
  the video. All pieces are red, like the painted wooden blocks.
- **Proportions.** The video's semicircle and arch are far wider than its square
  and go in on edge. Pieces here are only ever turned flat, so those two are
  scaled until their flat silhouette fits the 28 mm square hole. Corrected for
  the video's oblique camera, its triangle is close to equilateral, which also
  keeps it out of the round hole, and its arch is deeper than it looks.
- **The arch is the first concave piece.** Its collider is a compound of convex
  slices (two legs and a strip over each notch segment), since a single hull
  would fill the notch. Its hole is an exact offset of the outline rather than a
  scaled copy, and the countersink stops shrinking the hole's tongue at the
  hole's own clearance and instead slides it down, so the tongue's tip is
  chamfered without ever overhanging the bore (`archOutline` in
  `profiles.ts`). `fit.ts` gained `clearance()` for concave holes; refusals are
  checked against a hole's convex hull, which is a superset of it.
- **Cross-fits worth knowing.** The semicircle is small enough to pass the
  round, rectangle and arch holes too, and the rectangle fits the arch hole's
  crown. That is a half-disc's nature at this size, not a bug; every refusal the
  game relies on is in `tests/fit.test.ts` and `tests/drop.test.ts`.
- **Look.** Grey speckled carpet, a raised lid rim around a cooler grey panel
  with darker bores, a printed label band (generic shapes, no text or brand),
  and a strap handle that runs down the tub and lies on the carpet in front.
  Only the rim is a collider; the label and strap are visual. The camera sits a
  little lower (66°) so the tub's side shows, and the starting ring moved out
  to 188 mm so no piece hides behind it.
- `solid.ts` now finds creases by angle instead of a per-shape `smooth` flag,
  so a semicircle is round with a sharp flat side, and tags each hole's
  straight bore as geometry group 1 for shading.

## November 30: steady pieces, forgiving holes

Two reports from play: pieces shivered and wandered on the counter, and pieces
had to be dropped almost dead centre to go in.

- **The counter is a heightfield, not a box.** In Rapier, a many-sided hull
  resting on a box face far from the box's centre never sits still. The
  48-sided disc rattled and walked a centimetre or more, and the semicircle
  rocked in place indefinitely. Centring the box under the piece made it calm,
  which is how the cause was found. A flat heightfield, Rapier's own ground
  shape, settles every piece at once. A gridded trimesh worked too, but with
  `FIX_INTERNAL_EDGES` round pieces dropped from height fell straight through
  it, so the heightfield is the simpler choice.
- **The semicircle has 41 segments.** An odd count puts a flat facet, not a
  corner, at the bottom of its curve, so one that lands on its rounded edge
  rests on a face instead of balancing on a corner.
- **Piece colliders are plain prisms of the outline**, not the render mesh,
  whose quarter-millimetre bevels add hundreds of near-coplanar facets.
- **The lid's friction wins.** A piece dropped a couple of millimetres off
  catches the countersink, tips 15 to 20 degrees and goes down the bore at that
  angle. At Rapier's default averaged friction (0.5) it wedged there. The lid
  now uses 0.15 with the `Min` combine rule (`LID_FRICTION`), and a tilted
  piece slides on through.
- **Every hole is an exact offset of its piece**, not a scaled copy. Scaling
  left the rectangle hole 1.2 mm either side of the bar against 1.75 mm at the
  ends, and the triangle's sides tighter than its base. Each shape now has an
  `offset`, which cuts the hole, its countersink and the piece's bevels.
- **The arch is 25 mm wide**, down from 26, so it has as much room in the
  square hole as the square does.

Together these took the square from going into its own hole only when dropped
within 1 mm of centre to going in from 4 mm, and the circle from going into the
square hole 38% of the time at 2 mm off to every time at 4 mm.
`tests/rest.test.ts` holds pieces still, and `tests/drop.test.ts` now drops every
piece 3 mm off centre in four directions, into its own hole and the square one.
A 4 mm square-hole clearance was tried and rejected: it lets a rectangle turned
45 degrees through, which is a rule the game relies on.

## November 30, later: a first-visitor review

Three rounds of AI readers used the game cold in a real browser (phone and
laptop visitors, a visual-polish and an accessibility specialist), with each
round's ratings and fixes audited by a second model. What changed, and why:

- **Aim at the lid, not at the carried piece.** A held piece rides 20 mm up and
  the camera looks down at a slant, so a piece that looked over a hole landed
  10 to 13 mm short, more than any hole forgives. The pointer now aims at the
  lid's face, and the held piece's outline is drawn on whatever it is over.
  This, not the clearance, was most of "the holes are too tight".
- **Press, drag, let go.** Pressing a piece picks it up, dragging carries it
  with its landing outline below it, and letting go drops it on the outline
  (after it has caught up with the pointer). A second finger twists it; on a
  desktop Q/E, the arrows or the wheel turn it. An interim "tap to pick up,
  tap again to drop" mode was removed: Frank expected the second tap to drop
  the piece on its outline, and it went to the tap instead.
- **Instructions under the game, per device**, changing while a piece is held.
- **Pieces start in reach, at random.** Each load and each Reset scatters them
  across the front half of the table (within 105 degrees of the camera, 125 to
  178 mm out, at least 44 mm apart), and Reset also restores the view. Pieces
  used to start evenly round the tub, two of them behind it, and a tap on one
  of those dropped it against the far side of the tub; a press let go without
  moving now puts a piece back exactly where it was.
- **Owner decisions:** no progress count, nothing at the end (rule: it just
  sits there until Reset), and no reaction from a piece that does not fit.

The review's record (ledger, reports, and a summary page) was kept in
`review-loop/`, outside git.

The sections below retain the original design history; the current dimensions
and interaction behavior live in `src/config.ts` and `README.md`.

## 1. Vision

A browser recreation of the shape sorter joke. Two square panels: on one side a
mirror of your own webcam, on the other a real physics toy — a pail with a lid
full of holes and five pieces. Each piece belongs in its own hole, and every one
of them also fits through the square hole.

The left panel is only a mirror. The joke is that the person getting upset about
the shape sorter is you.

## 2. Locked v1 scope

- Two **1:1** panels: side by side when the viewport can afford it, stacked on a
  phone with the mirror shrunk so the puzzle keeps the thumb zone.
- Stylised 3D: a pale moulded lid over a pail on a speckled counter. Not a
  photo-real kitchen, not a tin pail.
- Five pieces: square, rectangle, circle, triangle, house. Every hole is open,
  every hole has a countersink, and every piece can be threaded through the
  square hole.
- Hybrid grabbing: drag to carry, release to drop, and rotate with the on-screen
  buttons, `Q`/`E`, the arrow keys, the mouse wheel, a right-drag, or a
  two-finger twist.
- The round ends quietly: when the fifth piece is in, the game sits there looking
  pleased with itself until `Reset` sends every piece home. (The self-emptying
  pail of v1 was removed — see §6.)
- Client-side recording of both panels into one downloadable video.
- Out of scope: sound (**see §7**), any reaction layer, scoreboards, a backend,
  deployment.

## 3. Units and layout

The whole scene is built at a **10x scale-up**: one millimetre of toy is one
centimetre of world, and `U(mm)` in `src/config.ts` converts. Rapier's solver is
tuned for metre-sized bodies, so scaling the toy up keeps the physics in its
comfortable range while every number in the source stays something you could
measure with a ruler on the real object. Gravity is scaled with it, which is also
what makes the pieces fall at the speed a hand-held toy does.

The counter is the pail's floor: the pail is a wall standing on the table, and
the lid is a plate resting on the rim.

## 4. The numbers that make the joke true

`CLEARANCE` is the only dial that matters, and its two jobs are in tension:

- It is how much room a piece gets in its own hole.
- Because the square hole *is* the square piece's own hole, it is also how much
  bigger the square hole is than the square piece — and therefore how much room
  every other piece gets, whether or not it is being rotated.

At 3 mm: the square hole is 28 mm across, the pieces sit around 25 mm, and
each needs roughly 1 mm of clearance on every side. Verified by
`tests/fit.test.ts` (analytically, in 2D) and `tests/drop.test.ts` (physically,
in a headless Rapier world):

| | fits its own hole | fits the square hole | can be broken by rotating |
|---|---|---|---|
| square | yes | yes | yes, 45° jams |
| rectangle | yes | yes | yes, 45° jams |
| circle | yes | yes, at any angle | no, it is round |
| triangle | yes | yes, at any angle | no, its widest is 26 |
| house | yes | yes | yes, 45° jams |

The square fits nothing else at any angle. So the square hole takes everything,
and the other holes still mean something.

`LID_T = 16` is the second number that matters, and it was arrived at the hard
way (see §5). The countersink at the top of each hole (`LID_FLARE`, 1.8 mm over
3.5 mm) is what lets a piece that is a millimetre or two off still find its way
in; `tests/drop.test.ts` covers that directly.

## 5. Findings worth keeping

Four real bugs, all invisible to reasoning and found by measuring (3 and 4 date
from the removed pour in §6, kept because the lessons are cheap to re-learn):

1. **Rapier trimesh flags.** The lid is a closed solid built from a single
   generator, with duplicated vertices so that sharp edges keep their own
   shading. Handed to Rapier as a bare `trimesh`, a piece that had entered a hole
   with clearance on every side would come to rest *hovering inside it*, with no
   contacts reported at all. The fix is `TriMeshFlags.ORIENTED |
   TriMeshFlags.FIX_INTERNAL_EDGES`: the first tells Rapier which side is solid,
   the second is documented as eliminating "incorrect bumps ... especially on flat
   surfaces", and it also merges the duplicated vertices that the edge fix needs
   in order to see the mesh as connected. `tests/lid.test.ts` guards the
   precondition for the `ORIENTED` claim by asserting every generated solid has
   positive signed volume.

2. **A thin lid is a trap.** With a 6 mm plate, a piece that tipped by 13° on
   impact self-locked in the bore and friction held it there, so pieces that
   genuinely fitted would hang. The tip a piece can absorb before wedging grows
   with the plate's thickness, so the lid was made nearly as thick as the pieces
   are. At 16 mm it takes about 38° of tip to jam, which a flat drop never
   reaches.

3. **A chute has to beat friction, not gravity.** The pail originally tipped
   about its rim by 118°, which leaves the bore as a chute 28° below horizontal.
   The pail's friction is 0.5, so anything up to `atan(0.5)`, or 26.6°, holds a
   piece still. The pieces therefore rode down the inside and stopped just short
   of the mouth, still in the tub, and the end-of-round reset tidied up after a
   pour that had never happened — which looks identical to a working pour unless
   you check *before* the reset. At 150° the chute is 60° and they slide out.
   `tests/show.mjs` is what caught it; the headless test's seating happened to
   pour at 118°, so it passed while the game did not.

4. **Stopped is not the same as asleep.** Rapier will not put a body to sleep
   while it rests against a body that is not static, and the pail has to be
   kinematic for the dump to move it. Pieces leaning on the pail therefore stay
   awake indefinitely, so the dump's "wait for the pieces to settle" beat sat on
   its four-second safety cap every single time. Asking about speed instead
   (`Sim.settled()`) is both honest and immune to it.

Also worth remembering: CCD was tried and removed. It changed no outcome, and
the plate is thick enough that a piece cannot cross it in one step.

## 6. End of round (removed)

The pail used to empty itself once every piece was in: lid aside, tip about the
rim, shake, settle, right in the air, lower, lid back, pieces home. Removed —
playtesting showed the pour reading as pieces "just falling out", and the pail
coming back down could cover pieces lying in its footprint ("under the bucket").
`Reset` is the whole mechanism now: it drops any held piece and sends everything
home. The lid, pail and counter are fixed bodies; the pieces are the only moving
bodies in the scene. `Sim.allBuried` stays as the round-complete query.

## 7. Sound (implemented)

Synthesised plastic clatter, no audio files — the crokinole bargain
(`crokinole/src/audio/synthesis.ts` plus a tested `impactSamples()`), retuned
for plastic: a filtered noise burst with a short pitch-swept body per voice in
`src/audio/sfx.ts`, with `src/audio/impacts.ts` turning per-frame body readings
into the four events (`lid-tap`, `through`, `counter-tap`, `settle`).

Routing is the mix: `AudioContext -> gameBus -> { destination,
MediaStreamAudioDestinationNode }`, and the mic is folded into that same
destination (`SfxEngine.attachMic`, never monitored locally so there is no
feedback). `MemeRecorder` records the resulting single mixed track plus the
side-by-side video, with a raw-mic fallback when the synth is unavailable and
video-only when the mic is denied.

## 8. Architecture

```
src/
  config.ts              every dimension in toy millimetres, and the world layout
  geometry/
    profiles.ts          piece silhouettes, hole layout, derived hole sizes
    fit.ts               can this silhouette be rotated into that hole (2D convex LP)
    solid.ts             one prism/plate builder, so mesh == collider by construction
    bodies.ts            the lid, the pieces, and the pail
  sim/
    world.ts             Rapier world, fixed 120 Hz timestep, sleeps when idle
    grab.ts              the hand: critically damped spring, flat hold, yaw only
  render/scene.ts        three.js scene, lighting, materials, picking
  ui/webcam.ts           the mirror
  ui/recorder.ts         both panels into one canvas, MediaRecorder out
  main.ts                wiring and the frame loop
```

Editing a shape means editing `profiles.ts`. The visual mesh, the convex hull,
the hole it sits in, and the fit tests all read from that one place, so the
puzzle cannot silently disagree with what is on screen.

## 9. Parked for later

- Sound, as above.
- Optional: voice in the recording (needs a mic prompt at startup and local
  muting so you do not hear yourself), and a WebCodecs path for iOS, where
  `MediaRecorder` support is inconsistent.
