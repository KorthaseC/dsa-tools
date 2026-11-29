/** Placement of the picture inside the token: the default fit and the automatic framings per figure type. */

import { TOKEN_SIZE, coinGeometry, type TokenLayout, type TokenSource } from './token-model';

export interface Framing {
  layout: TokenLayout;
  room: number;
  popOut: boolean;
}

/** The three proposals offered once the figure is known. */
export const FRAMINGS = [
  { label: 'Klassisch im Rahmen', room: 0, popOut: false },
  { label: 'Kopf bricht heraus', room: 1, popOut: true },
  { label: 'Dramatisch groß', room: 2, popOut: true },
];

/** Whole bodies are cut from head to hip, measured in head heights. */
const HEADS_TO_HIP = 3.3;

/** Fills the hole of the coin with the picture, centred (object-cover). */
export function coverHole(picture: { width: number; height: number }, room: number): TokenLayout {
  const geo = coinGeometry(room);
  const scale = (geo.rIn * 2) / Math.min(picture.width, picture.height);
  return { scale, x: geo.center - (picture.width * scale) / 2, y: geo.center - (picture.height * scale) / 2 };
}

/** Frames the figure for one of the `FRAMINGS`. Only for a picture whose figure is known. */
export function frameFigure(source: TokenSource, variant: number): Framing {
  const { room, popOut } = FRAMINGS[variant];
  const figure = source.figure!;
  const mask = source.mask!;
  const geo = coinGeometry(room);
  const unit = source.width / mask.width; // mask pixels → picture pixels
  const wide = figure.kind === 'wide';

  // The part of the figure the coin should show: from the head (if known) downwards.
  const figureTop = !wide && figure.head ? figure.head.top : figure.y;
  let height = figure.y + figure.height - figureTop;
  if (figure.kind === 'full') height = figure.head ? figure.head.height * HEADS_TO_HIP : height * 0.45;
  const centerX = !wide && figure.head ? figure.head.centerX : figure.x + figure.width / 2;

  // Where that top lands: inside the hole, just beyond the ring, or at the edge of the token.
  const top = [geo.center - geo.rIn * 0.9, geo.center - geo.rOut * 1.12, TOKEN_SIZE * 0.02][variant];
  // The body always runs on below the hole, so it disappears behind the ring.
  const bottom = geo.center + geo.rIn * 1.05;
  let scale = (bottom - top) / (height * unit);
  let y = top - figureTop * unit * scale;

  if (wide) {
    // Wings and the like may stick out sideways, but never beyond the token.
    const maxWidth = [geo.rIn * 2, geo.rOut * 2.5, TOKEN_SIZE * 0.98][variant];
    scale = Math.min(scale, maxWidth / (figure.width * unit));
    y = geo.center - (figure.y + figure.height / 2) * unit * scale;
  }
  return { layout: { scale, x: geo.center - centerX * unit * scale, y }, room, popOut };
}

/** Keeps the picture aligned with the coin when the coin changes its size. */
export function rescaleLayout(layout: TokenLayout, fromRoom: number, toRoom: number): TokenLayout {
  return zoomLayout(layout, TOKEN_SIZE / 2, TOKEN_SIZE / 2, coinGeometry(toRoom).half / coinGeometry(fromRoom).half);
}

/** Zooms by `factor` while the logical point (x, y) stays where it is. */
export function zoomLayout(layout: TokenLayout, x: number, y: number, factor: number): TokenLayout {
  const scale = Math.max(0.01, Math.min(20, layout.scale * factor));
  const applied = scale / layout.scale;
  return { scale, x: x - (x - layout.x) * applied, y: y - (y - layout.y) * applied };
}
