import React from 'react';
import { Color, PieceType } from '@chaturaji/rules';

interface ChessPieceProps {
  color: Color;
  type: PieceType;
  dead?: boolean;
  faceCenter?: boolean;
  boardOrientation?: Color;
}

const COLOR_ORDER: Record<Color, number> = {
  r: 0,
  b: 1,
  y: 2,
  g: 3,
};

const PALETTE: Record<Color | 'dead', { fill: string; stroke: string; detail: string }> = {
  r: { fill: '#dc352c', stroke: '#1c1917', detail: '#fca5a5' },
  b: { fill: '#2a7de1', stroke: '#1c1917', detail: '#93c5fd' },
  y: { fill: '#f0be1b', stroke: '#1c1917', detail: '#fef08a' },
  g: { fill: '#2e9e44', stroke: '#1c1917', detail: '#86efac' },
  dead: { fill: '#7d8590', stroke: '#2c323b', detail: '#a8b0bc' },
};

/**
 * Staunton-style vector chess pieces (45x45 viewBox) inspired by classic Lichess / chess.com sets,
 * colored for 4-player Chaturaji with crisp dark outlines for contrast on both light and dark squares.
 */
export const ChessPiece: React.FC<ChessPieceProps> = ({
  color,
  type,
  dead = false,
  faceCenter = false,
  boardOrientation = 'r',
}) => {
  const { fill, stroke, detail } = dead ? PALETTE.dead : PALETTE[color];
  const deg = faceCenter
    ? ((COLOR_ORDER[color] - COLOR_ORDER[boardOrientation] + 4) % 4) * 90
    : 0;

  return (
    <svg
      className={`piece-svg ${dead ? 'dead' : ''}`}
      style={deg !== 0 ? { rotate: `${deg}deg` } : undefined}
      viewBox="0 0 45 45"
      aria-hidden="true"
    >
      {type === 'K' && (
        <g
          fill={fill}
          stroke={stroke}
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {/* Cross */}
          <path d="M22.5 11.63V6M20 8h5" fill="none" strokeWidth="1.9" />
          {/* Center crown */}
          <path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5" />
          {/* Side lobes */}
          <path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z" />
          {/* Base bands */}
          <path d="M11.5 30c5.5-3 15.5-3 21 0" fill="none" stroke={detail} strokeWidth="1.3" />
          <path d="M11.5 33.5c5.5-3 15.5-3 21 0" fill="none" stroke={detail} strokeWidth="1.3" />
          <path d="M11.5 37c5.5-3 15.5-3 21 0" fill="none" stroke={stroke} strokeWidth="1.5" />
        </g>
      )}

      {type === 'R' && (
        <g
          fill={fill}
          stroke={stroke}
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {/* Mast */}
          <path d="M22.5 7.5V30" fill="none" strokeWidth="2" />
          {/* Mast pennant */}
          <path d="M22.5 7.5 L28 9.2 L22.5 10.8 Z" />
          {/* Horizontal yardarm */}
          <path d="M11 12.2 H34" fill="none" strokeWidth="1.9" />
          {/* Broad square-rigged billowing sail */}
          <path d="M12.5 12.2 H32.5 C34.4 17 34.4 22 32 27 H12 C13.8 22 13.8 17 12.5 12.2 Z" />
          {/* Sail seam lines */}
          <path d="M14 19.6 H32.8" fill="none" stroke={detail} strokeWidth="1.2" />
          <path d="M22.8 13.2 C23.6 17.5 23.6 22 22.6 26" fill="none" stroke={detail} strokeWidth="1.2" />
          {/* Curved Chaturaji boat hull */}
          <path d="M7.5 30 H37.5 C36 36.2 30.5 39 22.5 39 C14.5 39 9 36.2 7.5 30 Z" />
          {/* Hull plank highlight */}
          <path d="M11 33.8 Q22.5 36.5 34 33.8" fill="none" stroke={detail} strokeWidth="1.3" />
        </g>
      )}

      {type === 'B' && (
        <g
          fill={fill}
          stroke={stroke}
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {/* Base ribbons */}
          <path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.35.49-2.32.47-3-.5 1.35-1.46 3-2 3-2z" />
          <path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z" />
          {/* Top finial */}
          <circle cx="22.5" cy="8" r="2.5" />
          {/* Mitre cross & collar */}
          <path d="M17.5 26h10M15 30h15" fill="none" stroke={detail} strokeWidth="1.3" />
          <path d="M22.5 15.5v5M20 18h5" fill="none" stroke={detail} strokeWidth="1.6" />
        </g>
      )}

      {type === 'N' && (
        <g
          fill={fill}
          stroke={stroke}
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {/* Head & neck */}
          <path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21" />
          {/* Muzzle & jaw */}
          <path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3" />
          {/* Nostril & eye */}
          <circle cx="9.5" cy="25.5" r="0.7" fill={stroke} />
          <ellipse cx="14.9" cy="15.8" rx="0.8" ry="1.5" transform="rotate(30 14.9 15.8)" fill={stroke} />
          {/* Mane highlight */}
          <path d="M24.55 10.4l-.45 1.45.5.15c3.15 1 5.65 2.49 7.9 6.75S35.75 29.06 35.25 39" fill="none" stroke={detail} strokeWidth="1.2" />
        </g>
      )}

      {type === 'P' && (
        <g
          fill={fill}
          stroke={stroke}
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z" />
          <path d="M14.5 36.5h16" fill="none" stroke={detail} strokeWidth="1.2" />
        </g>
      )}
    </svg>
  );
};
