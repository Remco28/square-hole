import { holeCentres } from './geometry/bodies';
import { createViewer, type Viewer } from './render/scene';
import { Grabber } from './sim/grab';
import { createSim, type Sim, type Substep } from './sim/world';
import { ImpactWatcher } from './audio/impacts';
import { SfxEngine } from './audio/sfx';
import { requestMic, stopMic } from './ui/mic';
import { MemeRecorder } from './ui/recorder';
import { startMirror } from './ui/webcam';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const canvas = $<HTMLCanvasElement>('gl');
const video = $<HTMLVideoElement>('cam');
const hint = $<HTMLParagraphElement>('hint');
const mirrorNote = $<HTMLParagraphElement>('mirror-note');
const mirrorOff = $<HTMLDivElement>('mirror-off');
const recordButton = $<HTMLButtonElement>('record');
const resetButton = $<HTMLButtonElement>('reset');
const rotateLeft = $<HTMLButtonElement>('rotate-left');
const rotateRight = $<HTMLButtonElement>('rotate-right');

const recorder = new MemeRecorder();
const sfx = new SfxEngine();
const impacts = new ImpactWatcher();
let mirrorLive = false;

// Browsers only start audio from a real gesture. First touch unlocks the
// synth so gameplay clatters work even if the user never records.
const unlockAudio = (): void => {
  void sfx.unlock();
};
window.addEventListener('pointerdown', unlockAudio, { once: true });
window.addEventListener('keydown', unlockAudio, { once: true });

function download(url: string, extension: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = `square-hole-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${extension}`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function recordingLabel(seconds: number): string {
  const whole = Math.floor(seconds);
  return `Stop ${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

async function main(): Promise<void> {
  let sim: Sim;
  let viewer: Viewer;
  try {
    sim = await createSim();
    viewer = createViewer(canvas, sim.pieces);
  } catch (error) {
    hint.hidden = false;
    hint.textContent = 'This needs WebGL. Try a browser with hardware acceleration on.';
    console.error(error);
    return;
  }

  // The instructions follow the hand in use: touch words for a finger, mouse
  // and keyboard words for a pointer, and a different line while a piece is
  // held, which is exactly when "how do I turn it?" and "how do I drop it?"
  // come up.
  let touch = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  let holding = false;
  const showHint = (): void => {
    hint.innerHTML = touch
      ? holding
        ? 'Let go to drop it on its outline.<br>Twist with a second finger to turn it.'
        : 'Press a piece and drag it over a hole, then let go.<br>Twist with a second finger to turn it.'
      : holding
        ? 'Let go to drop it on its outline.<br>Q and E, the arrow keys or the wheel turn it.'
        : 'Drag a piece over a hole, then let go.<br>Q and E, the arrow keys or the wheel turn it while you drag.';
  };
  showHint();
  canvas.addEventListener('pointerdown', (event) => {
    const now = event.pointerType === 'touch' || event.pointerType === 'pen';
    if (now !== touch) {
      touch = now;
      showHint();
    }
  });

  const grabber = new Grabber({
    element: canvas,
    pick: (x, y) => viewer.pick(sim.pieces, x, y),
    atY: (x, y, height) => viewer.pointAt(x, y, height),
    onChange: (piece) => {
      canvas.dataset.holding = piece ? 'true' : 'false';
      holding = piece !== null;
      showHint();
    },
  });

  // The hand runs inside the fixed step so a carried piece follows the pointer
  // exactly, even on the step anything else is moving underneath it.
  const drivers: Substep = {
    before(dt) {
      grabber.before(dt);
    },
  };

  // --- controls ---------------------------------------------------------------
  // Turning the view keeps hold of a carried piece: it stays where it is in the
  // room, and the next pointer move picks up from the new angle.
  const rotate = (steps: number) => () => {
    viewer.rotateView(steps);
  };
  rotateLeft.addEventListener('click', rotate(-1));
  rotateRight.addEventListener('click', rotate(1));

  window.addEventListener('keydown', (event) => {
    if (event.repeat) return;
    if (event.key === 'q' || event.key === 'Q' || event.key === 'ArrowLeft') grabber.rotateSteps(-1);
    if (event.key === 'e' || event.key === 'E' || event.key === 'ArrowRight') grabber.rotateSteps(1);
    if (event.key === 'Escape') grabber.drop();
  });

  // A fresh scatter in front of the tub, seen from where the game starts.
  resetButton.addEventListener('click', () => {
    grabber.drop();
    sim.reset();
    viewer.resetView();
  });

  // --- recording --------------------------------------------------------------
  if (!recorder.supported) {
    recordButton.disabled = true;
    recordButton.dataset.unsupported = 'true';
    recordButton.textContent = 'No recorder';
    recordButton.title = 'This browser cannot record a canvas stream.';
  }
  // Busy, not disabled, while it starts or saves: a disabled button drops the
  // keyboard focus, and a keyboard user then had to Tab back to stop recording.
  let recordBusy = false;
  const setRecordBusy = (busy: boolean): void => {
    recordBusy = busy;
    recordButton.setAttribute('aria-disabled', String(busy));
  };
  recorder.onFinished(({ url, extension }) => {
    setRecordBusy(false);
    download(url, extension);
    recordButton.dataset.saved = 'true';
    recordButton.textContent = 'Saved';
    window.setTimeout(() => {
      if (recorder.recording) return;
      recordButton.dataset.saved = 'false';
      recordButton.textContent = 'Record';
    }, 2500);
  });
  recordButton.addEventListener('click', () => {
    if (recordBusy) return;
    void (async () => {
      if (recorder.recording) {
        setRecordBusy(true);
        recorder.stop();
        sfx.detachMic();
        stopMic();
        recorder.clearAudio();
        recordButton.dataset.recording = 'false';
        recordButton.textContent = 'Saving…';
        return;
      }
      setRecordBusy(true);
      recordButton.dataset.saved = 'false';
      recordButton.textContent = 'Starting…';
      try {
      // A click is a gesture, so the synth can start here if it hasn't yet.
      await sfx.unlock();
      const mic = await requestMic();
      if (sfx.ready) {
        // Game + mic arrive as one mixed track; never monitor the mic locally.
        sfx.attachMic(mic);
        recorder.attachAudio([sfx.recordTrack]);
      } else if (mic) {
        // Synth unavailable: the reaction still gets recorded, video-only for clicks.
        recorder.attachAudio(mic.getAudioTracks());
      }
      if (recorder.start()) {
        recordButton.dataset.recording = 'true';
        recordButton.textContent = recordingLabel(0);
      } else {
        sfx.detachMic();
        stopMic();
        recorder.clearAudio();
        recordButton.textContent = 'Record';
      }
      } catch (error) {
        sfx.detachMic();
        stopMic();
        recorder.clearAudio();
        recordButton.textContent = 'Try again';
        console.error('Recording could not start', error);
      } finally {
        setRecordBusy(false);
      }
    })();
  });
  window.setInterval(() => {
    if (recorder.recording) recordButton.textContent = recordingLabel(recorder.seconds);
  }, 250);

  // --- the mirror -------------------------------------------------------------
  // The puzzle must work even if the camera never arrives.
  void startMirror(video).then((ok) => {
    mirrorLive = ok;
    if (ok) return;
    mirrorOff.hidden = false;
    mirrorNote.textContent =
      'No camera, so no mirror. The puzzle still works. To see yourself, allow the camera and reload.';
  });

  // --- layout -----------------------------------------------------------------
  const resize = () => viewer.resize();
  new ResizeObserver(resize).observe(canvas.parentElement ?? canvas);
  window.addEventListener('resize', resize);

  // --- loop -------------------------------------------------------------------
  let last = performance.now();
  const frame = (now: number): void => {
    const elapsed = Math.min((now - last) / 1000, 0.25);
    last = now;

    // Nothing to integrate while every piece is asleep and no hand is holding one.
    if (grabber.holding || !sim.asleep()) sim.step(elapsed, drivers);
    for (const hit of impacts.observe(
      sim.pieces.map((piece) => {
        const p = piece.body.translation();
        const v = piece.body.linvel();
        return { x: p.x, y: p.y, z: p.z, vy: v.y, speed: Math.hypot(v.x, v.y, v.z) };
      }),
      sim.settled(),
      now / 1000,
    )) {
      sfx.play(hit.name, hit.strength);
    }
    viewer.sync(sim.pieces, grabber.holding);
    viewer.render();
    recorder.capture(mirrorLive ? video : null, canvas);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  if (import.meta.env.DEV) {
    // A handle for inspecting and poking at the running sim from the console:
    // `squareHole.sim.pieces[0].body.translation()`, `squareHole.viewer.project(...)`.
    Object.assign(window, { squareHole: { sim, viewer, grabber, holeCentres, sfx, recorder } });
  }
}

void main();
