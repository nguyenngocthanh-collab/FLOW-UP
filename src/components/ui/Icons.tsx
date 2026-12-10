import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function baseProps(size = 16, props?: IconProps): SVGProps<SVGSVGElement> {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    ...props,
  };
}

export function IconSun({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>
  );
}

export function IconMoon({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
    </svg>
  );
}

export function IconSparkles({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
      <path d="M19 3v3M20.5 4.5h-3M5 17v3M6.5 18.5h-3" />
    </svg>
  );
}

export function IconToday({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

export function IconTarget({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" />
    </svg>
  );
}

export function IconCalendar({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <rect x="3" y="4" width="18" height="17" rx="2.5" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  );
}

export function IconChart({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <path d="M4 19h16M7 15v-4M12 15V7M17 15v-6" />
    </svg>
  );
}

export function IconGrid({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  );
}

export function IconWorkspace({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <path d="M3 10.5L12 3l9 7.5" />
      <path d="M5 9.5V20h14V9.5" />
    </svg>
  );
}

export function IconLogOut({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="M16 17l5-5-5-5M21 12H9" />
    </svg>
  );
}

export function IconSend({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <path d="M12 19V5M5 12l7-7 7 7" />
    </svg>
  );
}

export function IconUndo({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <path d="M3 7v6h6" />
      <path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" />
    </svg>
  );
}

export function IconClose({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <path d="M18 6L6 18M6 6l12 12" />
    </svg>
  );
}

export function IconPlus({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function IconMenu({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <path d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  );
}

export function IconCheck({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <path d="M20 6L9 17l-5-5" />
    </svg>
  );
}

export function IconChevronLeft({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <path d="M15 18l-6-6 6-6" />
    </svg>
  );
}

export function IconChevronRight({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <path d="M9 18l6-6-6-6" />
    </svg>
  );
}

export function IconTimer({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2.5 1.5M9 2h6" />
    </svg>
  );
}

export function IconPulse({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <path d="M3 12h4l3-7 4 14 3-7h4" />
    </svg>
  );
}

export function IconCalc({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <rect x="4" y="2" width="16" height="20" rx="2" />
      <path d="M8 6h8M8 11h2M14 11h2M8 15h2M14 15h2M8 19h8" />
    </svg>
  );
}

export function IconFlame({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <path d="M12 2c.5 3.5-2 5.5-2 8.5a4 4 0 0 0 8 0c0-3-2.5-5-2-8.5 3 2 5 5.5 5 9.5a9 9 0 0 1-18 0c0-4 2.5-7.5 6-9.5z" />
    </svg>
  );
}

export function IconNote({ size, ...p }: IconProps) {
  return (
    <svg {...baseProps(size, p)}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6M8 13h8M8 17h5" />
    </svg>
  );
}
