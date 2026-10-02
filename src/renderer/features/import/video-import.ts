// Decision logic for importing external screen/camera videos as a take.
// Kept pure so the drop/dialog glue in app.ts stays thin.

// Mirrors IMPORTABLE_VIDEO_EXTENSIONS in the main-process import service,
// which re-validates every path; this copy only decides what the renderer
// offers to import.
const VIDEO_EXTENSIONS = ['.mp4', '.mov', '.m4v', '.webm', '.mkv'];

// Whole-word "cam"/"face" only, so names like "Camtasia export" or
// "interface demo" are not mistaken for camera footage.
const CAMERA_HINT = /(webcam|facecam|camera|selfie|(^|[^a-z])(cam|face)(?![a-z]))/i;
const SCREEN_HINT = /(screen|display|desktop|monitor)/i;

export type ImportSlot = 'screen' | 'camera';

export interface ImportSlots {
  screen: string | null;
  camera: string | null;
}

export type ImportAudioChoice = 'camera' | 'screen' | 'both' | 'none';

export interface ImportAudioAvailability {
  hasCamera: boolean;
  screenHasAudio: boolean;
  cameraHasAudio: boolean;
}

export interface ImportAudioRouting {
  audioSource: 'camera' | 'screen' | null;
  hasSystemAudio: boolean;
}

function baseName(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || '';
}

export function isVideoFileName(name: unknown): boolean {
  if (typeof name !== 'string') return false;
  const base = baseName(name);
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return false;
  return VIDEO_EXTENSIONS.includes(base.slice(dot).toLowerCase());
}

function hintFor(filePath: string): ImportSlot | null {
  const name = baseName(filePath);
  // Check camera first: "Screen camera.mp4" is far more likely a camera clip
  // than a screen recording.
  if (CAMERA_HINT.test(name)) return 'camera';
  if (SCREEN_HINT.test(name)) return 'screen';
  return null;
}

function otherSlot(slot: ImportSlot): ImportSlot {
  return slot === 'screen' ? 'camera' : 'screen';
}

/**
 * Place newly dropped/picked video paths into the screen and camera slots.
 * With `target`, the first video goes into that slot (a drop onto a specific
 * slot). Otherwise file-name hints decide, then empty slots fill screen-first.
 */
export function assignImportSlots(
  paths: unknown[],
  current: ImportSlots,
  target?: ImportSlot
): ImportSlots {
  const next: ImportSlots = { screen: current.screen, camera: current.camera };
  const videos = [...new Set(paths.filter(isVideoFileName) as string[])];

  const place = (slot: ImportSlot, filePath: string) => {
    const other = otherSlot(slot);
    if (next[other] === filePath) next[other] = next[slot];
    next[slot] = filePath;
  };

  if (target && videos.length > 0) {
    place(target, videos[0]);
    if (videos[1]) place(otherSlot(target), videos[1]);
    return next;
  }

  const hinted = videos.map((filePath) => ({ filePath, hint: hintFor(filePath) }));
  const claimed = new Set<ImportSlot>();
  for (const { filePath, hint } of hinted) {
    if (hint && !claimed.has(hint)) {
      place(hint, filePath);
      claimed.add(hint);
    }
  }
  for (const { filePath } of hinted) {
    if (next.screen === filePath || next.camera === filePath) continue;
    let slot: ImportSlot;
    if (!claimed.has('screen') && !next.screen) slot = 'screen';
    else if (!claimed.has('camera') && !next.camera) slot = 'camera';
    else if (!claimed.has('screen')) slot = 'screen';
    else if (!claimed.has('camera')) slot = 'camera';
    else continue;
    place(slot, filePath);
    claimed.add(slot);
  }
  return next;
}

export function getImportAudioChoices(availability: ImportAudioAvailability): ImportAudioChoice[] {
  const cameraAudio = availability.hasCamera && availability.cameraHasAudio;
  const choices: ImportAudioChoice[] = [];
  if (cameraAudio) choices.push('camera');
  if (availability.screenHasAudio) choices.push('screen');
  if (cameraAudio && availability.screenHasAudio) choices.push('both');
  choices.push('none');
  return choices;
}

export function defaultImportAudioChoice(availability: ImportAudioAvailability): ImportAudioChoice {
  // An externally recorded camera clip almost always carries the voice.
  return getImportAudioChoices(availability)[0];
}

/**
 * The audio choice to show in the dialog. Until the user picks one, follow
 * the default as probes arrive (a pending probe reports no audio, so a default
 * computed early would otherwise stick at "none"). A user pick is kept while
 * it remains possible.
 */
export function pickImportAudioChoice(
  current: unknown,
  chosenByUser: boolean,
  availability: ImportAudioAvailability
): ImportAudioChoice {
  const choices = getImportAudioChoices(availability);
  if (chosenByUser && choices.includes(current as ImportAudioChoice)) {
    return current as ImportAudioChoice;
  }
  return choices[0];
}

/**
 * Map the dialog's audio choice onto the take's audio fields:
 * - camera: voice from the camera file
 * - screen: voice/sound from the screen file
 * - both:   voice from camera, screen sound mixed in as system audio
 */
export function resolveImportAudio(
  choice: unknown,
  availability: ImportAudioAvailability
): ImportAudioRouting {
  const choices = getImportAudioChoices(availability);
  const effective = choices.includes(choice as ImportAudioChoice)
    ? (choice as ImportAudioChoice)
    : choices[0];
  switch (effective) {
    case 'camera':
      return { audioSource: 'camera', hasSystemAudio: false };
    case 'screen':
      return { audioSource: 'screen', hasSystemAudio: false };
    case 'both':
      return { audioSource: 'camera', hasSystemAudio: true };
    default:
      return { audioSource: null, hasSystemAudio: false };
  }
}

// Lengths that differ by more than this are worth telling the user about:
// it usually means one recording started or stopped well before the other.
const DURATION_MISMATCH_WARN_SEC = 2;

export function describeImportDurationMismatch(
  screenDurationSec: unknown,
  cameraDurationSec: unknown
): string | null {
  const screen = Number(screenDurationSec);
  const camera = Number(cameraDurationSec);
  if (!(screen > 0) || !(camera > 0)) return null;
  const diff = Math.abs(screen - camera);
  if (diff <= DURATION_MISMATCH_WARN_SEC) return null;
  const longer = screen > camera ? 'screen' : 'camera';
  return `The ${longer} video is ${Math.round(diff)}s longer; the take was cut to the shorter one. If they look out of sync, the two recordings did not start at the same moment.`;
}

export function describeSkippedImportFiles(paths: unknown[]): string | null {
  const skipped = paths.filter((p) => !isVideoFileName(p)).length;
  if (skipped === 0) return null;
  const subject = skipped === 1 ? 'a file that is' : `${skipped} files that are`;
  return `Skipped ${subject} not a supported video (${VIDEO_EXTENSIONS.join(', ')}).`;
}
