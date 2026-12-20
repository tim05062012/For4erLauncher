import React from 'react';
import type { AccountPublic } from '../types';

const PIXELS: Record<string, string> = {
  H: '#2f1d12',
  h: '#3d2718',
  S: '#b98a6b',
  s: '#a97b5e',
  N: '#8f6349',
  M: '#5b3a26',
  W: '#f5f1ff',
  E: '#7c5cff',
};

// 8x8 пиксельное лицо в духе классического скина
const FACE = [
  'HHHHHHHH',
  'HHhhhHHH',
  'HSSSSSSH',
  'SSSSSSSS',
  'SWESSEWS',
  'SSSSSSSS',
  'SSSNNSSS',
  'SSMHHMSS',
];

function PixelFace({ size }: { size: number }) {
  const rects: React.ReactNode[] = [];
  FACE.forEach((row, y) => {
    row.split('').forEach((ch, x) => {
      const color = PIXELS[ch] || PIXELS.S;
      if (x === 2 && y === 4) return; // глаз рисуем отдельно
      rects.push(<rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill={color} />);
    });
  });
  // аккуратные глаза: белок + фиолетовая радужка
  const eyes = (
    <g key="eyes">
      <rect x="1" y="4" width="1" height="1" fill={PIXELS.W} />
      <rect x="2" y="4" width="1" height="1" fill={PIXELS.E} />
      <rect x="5" y="4" width="1" height="1" fill={PIXELS.E} />
      <rect x="6" y="4" width="1" height="1" fill={PIXELS.W} />
    </g>
  );
  return (
    <span className="avatar avatar--pixel" style={{ width: size, height: size, borderRadius: Math.max(8, Math.round(size * 0.26)) }}>
      <svg width={size} height={size} viewBox="0 0 8 8" shapeRendering="crispEdges" aria-hidden="true">
        {rects}
        {eyes}
      </svg>
    </span>
  );
}

function hueFrom(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
  return h;
}

export function AccountAvatar({
  account,
  avatarUrl,
  size = 38,
}: {
  account: AccountPublic | null | undefined;
  avatarUrl?: string | null;
  size?: number;
}) {
  if (!account) {
    return (
      <span
        className="avatar avatar--empty"
        style={{ width: size, height: size, borderRadius: Math.max(8, Math.round(size * 0.26)) }}
      >
        <svg width={size * 0.5} height={size * 0.5} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5" />
        </svg>
      </span>
    );
  }
  if (account.type === 'offline') {
    return <PixelFace size={size} />;
  }
  const hue = hueFrom(account.uuid || account.name);
  if (avatarUrl) {
    return (
      <span className="avatar avatar--img" style={{ width: size, height: size, borderRadius: Math.max(8, Math.round(size * 0.26)) }}>
        <img src={avatarUrl} alt={account.name} draggable={false} />
      </span>
    );
  }
  return (
    <span
      className="avatar avatar--letter"
      style={{
        width: size,
        height: size,
        borderRadius: Math.max(8, Math.round(size * 0.26)),
        fontSize: Math.round(size * 0.42),
        background: `linear-gradient(140deg, hsl(${hue} 78% 62%), hsl(${(hue + 55) % 360} 72% 36%))`,
      }}
    >
      {(account.name || '?').slice(0, 1).toUpperCase()}
    </span>
  );
}
