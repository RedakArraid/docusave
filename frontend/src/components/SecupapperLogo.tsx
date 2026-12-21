interface SecupapperMarkProps {
  size?: number;
  variant?: 'color' | 'vibrant' | 'mono';
  className?: string;
}

const BLADE_POINTS = '32.55,16.08 50,6 67.45,16.08 67.45,36.23';
const ANGLES = [0, 60, 120, 180, 240, 300] as const;

const PALETTES = {
  color: ['#4338CA', '#0F766E'],
  vibrant: ['#6366F1', '#14B8A6'],
  mono: ['#FFFFFF', '#FFFFFF'],
} as const;

export function SecupapperMark({
  size = 32,
  variant = 'color',
  className = '',
}: SecupapperMarkProps) {
  const [evenColor, oddColor] = PALETTES[variant];

  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      className={className}
    >
      {ANGLES.map((angle, idx) => (
        <polygon
          key={angle}
          points={BLADE_POINTS}
          fill={idx % 2 === 0 ? evenColor : oddColor}
          transform={`rotate(${angle} 50 50)`}
        />
      ))}
    </svg>
  );
}

interface SecupapperLogoProps {
  size?: number;
  variant?: 'color' | 'vibrant' | 'mono';
  textClassName?: string;
  className?: string;
}

export function SecupapperLogo({
  size = 32,
  variant = 'color',
  textClassName = 'text-slate-900 text-lg font-bold tracking-tight',
  className = '',
}: SecupapperLogoProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <SecupapperMark size={size} variant={variant} className="shrink-0" />
      <span className={textClassName}>Secupapper</span>
    </span>
  );
}
