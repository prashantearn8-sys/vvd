/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useId } from "react";

interface BrandLogoProps {
  size?: number;
  className?: string;
}

/**
 * MONO-TRANSCODER architectural monogram emblem.
 * Features a chamfered obsidian chassis, folded warm-ivory M-blades,
 * and an emerald precision transcode vector + calibration prism.
 */
export const BrandLogo: React.FC<BrandLogoProps> = ({ size = 36, className = "" }) => {
  const uid = useId().replace(/:/g, "");
  const bgId = `mt-bg-${uid}`;
  const rimId = `mt-rim-${uid}`;
  const ivoryId = `mt-ivory-${uid}`;
  const emeraldId = `mt-emerald-${uid}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <defs>
        <linearGradient id={bgId} x1="48" y1="24" x2="464" y2="488" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1E1E24" />
          <stop offset="52%" stopColor="#0B0B0E" />
          <stop offset="100%" stopColor="#040406" />
        </linearGradient>
        <linearGradient id={rimId} x1="32" y1="32" x2="480" y2="480" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FAF7F0" stopOpacity="0.28" />
          <stop offset="45%" stopColor="#52525B" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#10B981" stopOpacity="0.42" />
        </linearGradient>
        <linearGradient id={ivoryId} x1="108" y1="120" x2="260" y2="392" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FAF7F0" />
          <stop offset="100%" stopColor="#DFDCD3" />
        </linearGradient>
        <linearGradient id={emeraldId} x1="256" y1="298" x2="404" y2="120" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#059669" />
          <stop offset="55%" stopColor="#10B981" />
          <stop offset="100%" stopColor="#34D399" />
        </linearGradient>
      </defs>

      {/* Machined Obsidian Chassis */}
      <rect x="12" y="12" width="488" height="488" rx="112" fill={`url(#${bgId})`} />
      <rect x="14" y="14" width="484" height="484" rx="110" stroke={`url(#${rimId})`} strokeWidth="6" />

      {/* Precision Inner Hairline */}
      <rect x="40" y="40" width="432" height="432" rx="86" stroke="#27272A" strokeWidth="3" strokeOpacity="0.85" />

      {/* Left Ivory Folded-File Blade */}
      <path
        d="M108 158 L146 120 L184 120 L256 208 L256 296 L172 194 L172 392 L108 392 Z"
        fill={`url(#${ivoryId})`}
      />

      {/* Emerald Transcode Diagonal Vector */}
      <path
        d="M256 208 L330 120 L404 120 L256 296 Z"
        fill={`url(#${emeraldId})`}
      />

      {/* Right Ivory Output Pillar */}
      <path
        d="M340 214 L404 138 L404 354 L366 392 L340 392 Z"
        fill={`url(#${ivoryId})`}
      />

      {/* Center Emerald Calibration Prism */}
      <path
        d="M256 320 L292 356 L256 392 L220 356 Z"
        fill={`url(#${emeraldId})`}
      />
    </svg>
  );
};

export default BrandLogo;
