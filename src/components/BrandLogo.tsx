interface BrandLogoProps {
  size?: number;
  variant?: 'default' | 'inverted';
  className?: string;
}

export function BrandLogo({ size = 36, variant = 'default', className = '' }: BrandLogoProps) {
  const isInverted = variant === 'inverted';
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      width={size}
      height={size}
      role="img"
      aria-label="Hash3 Media icon"
      className={`shrink-0 block ${className}`}
    >
      <defs>
        <linearGradient id="h3UnifiedBg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#1E88FF" />
          <stop offset="55%" stopColor="#0D62E8" />
          <stop offset="100%" stopColor="#073DA6" />
        </linearGradient>
        <linearGradient id="h3UnifiedShine" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.24" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
      </defs>

      {isInverted ? (
        <path
          d="M96 84 C96 54 128 36 154 50 L446 218 C472 233 472 279 446 294 L154 462 C128 476 96 458 96 428 Z"
          fill="#FFFFFF"
        />
      ) : (
        <>
          <rect width="512" height="512" rx="116" fill="url(#h3UnifiedBg)" />
          <rect x="20" y="20" width="472" height="216" rx="96" fill="url(#h3UnifiedShine)" />
          <path
            d="M118 112 C118 86 146 70 168 83 L424 224 C446 237 446 275 424 288 L168 429 C146 442 118 426 118 400 Z"
            fill="#FFFFFF"
            fillOpacity="0.16"
          />
        </>
      )}

      {/* Unified #3 monogram */}
      <g
        stroke={isInverted ? '#0D62E8' : '#FFFFFF'}
        strokeWidth="30"
        strokeLinecap="round"
        fill="none"
      >
        <line x1="168" y1="168" x2="148" y2="344" />
        <line x1="232" y1="168" x2="212" y2="344" />
        <line x1="126" y1="222" x2="256" y2="222" />
        <line x1="118" y1="292" x2="248" y2="292" />
      </g>
      <path
        d="M286 184 C308 160 344 156 374 170 C398 182 406 206 396 230 C388 248 374 256 356 260 C380 264 402 280 402 310 C402 344 366 368 320 366 C294 364 274 352 264 334"
        stroke={isInverted ? '#0D62E8' : '#FFFFFF'}
        strokeWidth="34"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
}
