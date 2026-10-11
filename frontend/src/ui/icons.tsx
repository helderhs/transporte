interface P {
  size?: number;
  strokeWidth?: number;
}

const svg = (size: number, strokeWidth: number, children: React.ReactNode) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    {children}
  </svg>
);

export function SignalIcon({ size = 24, strokeWidth = 1.8 }: P) {
  return svg(
    size,
    strokeWidth,
    <>
      <rect x="8" y="2" width="8" height="13" rx="2.5" />
      <circle cx="12" cy="6" r="1.6" fill="currentColor" />
      <circle cx="12" cy="11" r="1.6" />
      <path d="M12 15v7M9 22h6" />
    </>,
  );
}

export function RoadIcon({ size = 24, strokeWidth = 1.8 }: P) {
  return svg(
    size,
    strokeWidth,
    <>
      <path d="M8 2 4 22M16 2l4 20" />
      <path d="M12 3v3M12 10v4M12 18v3" />
    </>,
  );
}

export function BridgeIcon({ size = 24, strokeWidth = 1.8 }: P) {
  return svg(
    size,
    strokeWidth,
    <>
      <path d="M2 9h20" />
      <path d="M2 9c3 0 4 6 10 6s7-6 10-6" />
      <path d="M6 12v8M18 12v8M12 15v5" />
      <path d="M2 20h20" />
    </>,
  );
}

export function TunnelIcon({ size = 24, strokeWidth = 1.8 }: P) {
  return svg(
    size,
    strokeWidth,
    <>
      <path d="M2 20 9 6l3 3 3-4 7 15" />
      <path d="M8.5 20v-3.5a3.5 3.5 0 0 1 7 0V20" />
      <path d="M2 20h20" />
    </>,
  );
}

export function RailDepotIcon({ size = 24, strokeWidth = 1.8 }: P) {
  return svg(
    size,
    strokeWidth,
    <>
      <path d="M2 11 12 4l10 7" />
      <path d="M4 10v11h16V10" />
      <path d="M8 21v-6a4 4 0 0 1 8 0v6" />
      <path d="M10.5 21v-4M13.5 21v-4" />
    </>,
  );
}

export function GarageIcon({ size = 24, strokeWidth = 1.8 }: P) {
  return svg(
    size,
    strokeWidth,
    <>
      <path d="M3 21V9l9-6 9 6v12" />
      <path d="M7 21v-8h10v8" />
      <path d="M7 16h10M7 18.5h10" />
    </>,
  );
}
