// The Swipe logo, traced from the supplied artwork so it stays sharp at any size and takes the text colour.
import { MARK, WORD } from './logoPaths.js';

// variant: "mark" (arrow only), "h" (arrow + wordmark side by side), "stack" (the original stacked lockup)
export default function Logo({ variant = 'h', height = 26, className = '', title = 'Swipe' }) {
  const [mx, my, mw, mh] = MARK.box, [wx, wy, ww, wh] = WORD.box;
  if (variant === 'mark') {
    return <svg className={className} viewBox={`${mx} ${my} ${mw} ${mh}`} height={height} width={(height * mw) / mh} role="img" aria-label={title}><path fill="currentColor" fillRule="evenodd" d={MARK.d} /></svg>;
  }
  if (variant === 'stack') {
    // same placement as the original image: mark centred over the wordmark
    return (
      <svg className={className} viewBox="58 31 238 197" height={height} width={(height * 238) / 197} role="img" aria-label={title}>
        <g fill="currentColor" fillRule="evenodd"><g transform="translate(56 28)"><path d={MARK.d} /></g><g transform="translate(56 191)"><path d={WORD.d} /></g></g>
      </svg>
    );
  }
  // horizontal: wordmark scaled to ~38% of the arrow's height so it stays legible next to it
  const s = (mh * 0.38) / wh, gap = 34, w = mw + gap + ww * s;
  return (
    <svg className={className} viewBox={`0 0 ${w} ${mh}`} height={height} width={(height * w) / mh} role="img" aria-label={title}>
      <g fill="currentColor" fillRule="evenodd">
        <g transform={`translate(${-mx} ${-my})`}><path d={MARK.d} /></g>
        <g transform={`translate(${mw + gap - wx * s} ${(mh - wh * s) / 2 - wy * s}) scale(${s})`}><path d={WORD.d} /></g>
      </g>
    </svg>
  );
}
// Faint arrow used behind event covers that have no photo yet
export function Watermark() { const [x, y, w, h] = MARK.box; return <svg className="wm" viewBox={`${x} ${y} ${w} ${h}`} aria-hidden="true"><path fill="currentColor" fillRule="evenodd" d={MARK.d} /></svg>; }
