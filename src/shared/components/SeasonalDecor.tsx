import { useUiStore } from '@/shared/store/uiStore'

const NOEL_BULBS = [
  { x: 60, y: 11, color: '#ef4444', delay: '0s' },
  { x: 160, y: 15, color: '#facc15', delay: '0.4s' },
  { x: 260, y: 11, color: '#22c55e', delay: '0.9s' },
  { x: 360, y: 15, color: '#60a5fa', delay: '1.3s' },
  { x: 460, y: 11, color: '#ef4444', delay: '0.2s' },
  { x: 560, y: 15, color: '#facc15', delay: '0.7s' },
  { x: 660, y: 11, color: '#22c55e', delay: '1.1s' },
  { x: 760, y: 15, color: '#60a5fa', delay: '1.6s' },
  { x: 860, y: 11, color: '#ef4444', delay: '0.5s' },
  { x: 960, y: 15, color: '#facc15', delay: '1.0s' },
  { x: 1060, y: 11, color: '#22c55e', delay: '1.4s' },
  { x: 1160, y: 15, color: '#ef4444', delay: '0.3s' },
  { x: 1260, y: 11, color: '#60a5fa', delay: '0.8s' },
  { x: 1360, y: 15, color: '#facc15', delay: '1.2s' },
]

/** Delicate SVG garland/fairy-lights hanging inside the top edge of Navbar. */
export function SeasonalNavbarGarland() {
  const activeSeason = useUiStore((s) => s.activeSeason)
  const decorations = useUiStore((s) => s.seasonalConfig.decorations)
  const intensity = useUiStore((s) => s.seasonalConfig.intensity)

  if (activeSeason === 'default' || intensity === 'off') return null

  return (
    <>
      <div className="seasonal-navbar-strip" aria-hidden="true" />
      {decorations && intensity !== 'subtle' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-0 overflow-hidden"
        >
          {activeSeason === 'noel' && (
            <svg
              viewBox="0 0 1440 24"
              preserveAspectRatio="xMidYMin slice"
              className="h-6 w-full opacity-90"
            >
              <path
                d="M0 3 Q 100 18 200 3 T 400 3 T 600 3 T 800 3 T 1000 3 T 1200 3 T 1440 3"
                fill="none"
                stroke="rgba(46,139,103,0.45)"
                strokeWidth="1.2"
              />
              {NOEL_BULBS.map((b, i) => (
                <g
                  key={i}
                  className="animate-seasonal-twinkle"
                  style={{ animationDelay: b.delay }}
                >
                  <circle cx={b.x} cy={b.y} r="6" fill={b.color} opacity="0.22" />
                  <circle cx={b.x} cy={b.y} r="2.7" fill={b.color} />
                  <rect x={b.x - 1.2} y={b.y - 4.2} width="2.4" height="2" rx="0.5" fill="#475569" />
                </g>
              ))}
            </svg>
          )}

          {(activeSeason === 'tet' || activeSeason === 'mid-autumn') && (
            <div className="flex h-7 w-full items-start justify-between px-4 sm:px-10">
              {[0, 1].map((idx) => (
                <svg
                  key={idx}
                  viewBox="0 0 24 30"
                  className="h-7 w-6 animate-seasonal-sway drop-shadow-sm"
                  style={{ animationDelay: idx === 0 ? '0s' : '1.4s' }}
                >
                  <line x1="12" y1="0" x2="12" y2="5" stroke="#eab308" strokeWidth="1" />
                  <rect x="8" y="4.5" width="8" height="2.2" rx="1" fill="#eab308" />
                  <ellipse
                    cx="12"
                    cy="13"
                    rx="7"
                    ry="6.8"
                    fill={activeSeason === 'tet' ? '#dc2626' : '#e07a2f'}
                  />
                  <ellipse
                    cx="12"
                    cy="13"
                    rx="3.2"
                    ry="6.6"
                    fill="none"
                    stroke="#facc15"
                    strokeWidth="0.7"
                    opacity="0.7"
                  />
                  <rect x="9" y="19.5" width="6" height="2" rx="0.8" fill="#eab308" />
                  <line x1="12" y1="21.5" x2="12" y2="28" stroke="#facc15" strokeWidth="1.2" />
                  <circle cx="12" cy="28" r="1.2" fill="#facc15" />
                </svg>
              ))}
            </div>
          )}

          {(activeSeason === 'new-year' || activeSeason === 'national-day') && (
            <svg
              viewBox="0 0 1440 20"
              preserveAspectRatio="xMidYMin slice"
              className="h-5 w-full"
            >
              {[120, 310, 520, 740, 960, 1180, 1340].map((x, idx) => (
                <path
                  key={x}
                  d={`M${x} 3 L${x + 1.5} 7.5 L${x + 6} 9 L${x + 1.5} 10.5 L${x} 15 L${x - 1.5} 10.5 L${x - 6} 9 L${x - 1.5} 7.5 Z`}
                  fill={activeSeason === 'national-day' ? '#facc15' : idx % 2 === 0 ? '#f5d061' : '#60a5fa'}
                  className="animate-seasonal-twinkle"
                  style={{ animationDelay: `${idx * 0.35}s` }}
                  opacity="0.85"
                />
              ))}
            </svg>
          )}

          {activeSeason === 'halloween' && (
            <div className="flex h-10 w-full items-start justify-between">
              <svg viewBox="0 0 56 44" className="h-10 w-14 opacity-45">
                <path
                  d="M0 0 L52 0 M0 0 L42 22 M0 0 L26 36 M0 0 L6 42 M16 0 Q13 10 8 15 Q4 19 0 21 M32 0 Q27 16 17 26 Q9 32 0 34"
                  fill="none"
                  stroke="#a78bfa"
                  strokeWidth="1"
                />
              </svg>
              <svg viewBox="0 0 56 44" className="h-10 w-14 -scale-x-100 opacity-45">
                <path
                  d="M0 0 L52 0 M0 0 L42 22 M0 0 L26 36 M0 0 L6 42 M16 0 Q13 10 8 15 Q4 19 0 21 M32 0 Q27 16 17 26 Q9 32 0 34"
                  fill="none"
                  stroke="#fb923c"
                  strokeWidth="1"
                />
              </svg>
            </div>
          )}

          {(activeSeason === 'spring' ||
            activeSeason === 'valentine' ||
            activeSeason === 'autumn' ||
            activeSeason === 'winter' ||
            activeSeason === 'summer') && (
            <svg
              viewBox="0 0 1440 16"
              preserveAspectRatio="xMidYMin slice"
              className="h-4 w-full opacity-60"
            >
              {[180, 480, 760, 1080, 1320].map((x, idx) => (
                <circle
                  key={x}
                  cx={x}
                  cy={idx % 2 === 0 ? 5 : 8}
                  r={idx % 2 === 0 ? 2 : 1.5}
                  fill="rgb(var(--color-primary))"
                  className="animate-seasonal-twinkle"
                  style={{ animationDelay: `${idx * 0.5}s` }}
                />
              ))}
            </svg>
          )}
        </div>
      )}
    </>
  )
}

/** Tiny seasonal SVG emblem perched on the corner of the "Tool" logo box. */
export function SeasonalLogoAccent() {
  const activeSeason = useUiStore((s) => s.activeSeason)
  const decorations = useUiStore((s) => s.seasonalConfig.decorations)
  const intensity = useUiStore((s) => s.seasonalConfig.intensity)

  if (activeSeason === 'default' || !decorations || intensity === 'off' || intensity === 'subtle') return null

  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute -right-2 -top-2 flex h-5 w-5 items-center justify-center drop-shadow-sm"
    >
      {activeSeason === 'noel' && (
        <svg viewBox="0 0 24 24" className="h-5 w-5 rotate-12">
          <path d="M4 16 C6 6 15 4 20 11 L15 16 Z" fill="#dc2626" />
          <rect x="3" y="15" width="14" height="3.6" rx="1.8" fill="#f8fafc" />
          <circle cx="20.2" cy="11.2" r="2.2" fill="#f8fafc" />
        </svg>
      )}
      {activeSeason === 'tet' && (
        <svg viewBox="0 0 24 24" className="h-4 w-4">
          {[0, 72, 144, 216, 288].map((deg) => (
            <ellipse
              key={deg}
              cx="12"
              cy="6.5"
              rx="3"
              ry="4.2"
              fill="#facc15"
              transform={`rotate(${deg} 12 12)`}
            />
          ))}
          <circle cx="12" cy="12" r="2.4" fill="#dc2626" />
        </svg>
      )}
      {(activeSeason === 'new-year' || activeSeason === 'national-day') && (
        <svg viewBox="0 0 24 24" className="h-4 w-4 animate-seasonal-twinkle">
          <path
            d="M12 2 L14.7 9.2 L22 9.8 L16.3 14.5 L18.2 21.8 L12 17.7 L5.8 21.8 L7.7 14.5 L2 9.8 L9.3 9.2 Z"
            fill="#facc15"
          />
        </svg>
      )}
      {activeSeason === 'valentine' && (
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 animate-seasonal-twinkle">
          <path
            d="M12 21s-7-4.5-9.2-9C1.1 8.4 3.4 4.5 7.4 4.5c2.2 0 3.7 1.2 4.6 2.6.9-1.4 2.4-2.6 4.6-2.6 4 0 6.3 3.9 4.6 7.5-2.2 4.5-9.2 9-9.2 9z"
            fill="#e11d48"
          />
        </svg>
      )}
      {activeSeason === 'spring' && (
        <svg viewBox="0 0 24 24" className="h-4 w-4">
          {[0, 72, 144, 216, 288].map((deg) => (
            <ellipse
              key={deg}
              cx="12"
              cy="6.8"
              rx="2.8"
              ry="4"
              fill="#f472b6"
              transform={`rotate(${deg} 12 12)`}
            />
          ))}
          <circle cx="12" cy="12" r="2.2" fill="#fde68a" />
        </svg>
      )}
      {activeSeason === 'mid-autumn' && (
        <svg viewBox="0 0 24 24" className="h-4 w-4">
          <path d="M16 4a8 8 0 1 0 4 14.9A9 9 0 0 1 16 4z" fill="#facc15" />
        </svg>
      )}
      {activeSeason === 'halloween' && (
        <svg viewBox="0 0 24 24" className="h-5 w-5 rotate-12">
          <path d="M12 3 L17 16 H7 Z" fill="#6d28d9" />
          <ellipse cx="12" cy="16.5" rx="8.5" ry="2.5" fill="#4c1d95" />
          <rect x="8.5" y="13.5" width="7" height="2" rx="0.5" fill="#f97316" />
        </svg>
      )}
      {activeSeason === 'autumn' && (
        <svg viewBox="0 0 24 24" className="h-4 w-4 rotate-12">
          <path
            d="M12 2 L14 8 L20 7 L16 12 L21 15 L14 15 L12 22 L10 15 L3 15 L8 12 L4 7 L10 8 Z"
            fill="#d97706"
          />
        </svg>
      )}
      {activeSeason === 'winter' && (
        <svg viewBox="0 0 24 24" className="h-4 w-4">
          <path
            d="M12 2v20M2 12h20M4.9 4.9l14.2 14.2M19.1 4.9L4.9 19.1"
            stroke="#7dd3fc"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      )}
    </span>
  )
}

/** Ultra-subtle corner atmospheric SVG silhouettes (auto-hidden when editing a note). */
export function SeasonalCornerSilhouette() {
  const activeSeason = useUiStore((s) => s.activeSeason)
  const decorations = useUiStore((s) => s.seasonalConfig.decorations)
  const intensity = useUiStore((s) => s.seasonalConfig.intensity)
  const editingNoteId = useUiStore((s) => s.editingNoteId)

  if (
    activeSeason === 'default' ||
    !decorations ||
    intensity === 'off' ||
    intensity === 'subtle' ||
    editingNoteId !== null
  ) {
    return null
  }

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
    >
      {(activeSeason === 'noel' || activeSeason === 'winter') && (
        <>
          <svg
            viewBox="0 0 360 140"
            className="absolute bottom-0 left-0 h-28 w-72 text-accent-teal opacity-[0.08] dark:opacity-[0.12] sm:h-36 sm:w-96"
          >
            <path
              d="M0 140 L0 112 Q80 94 170 118 Q260 102 360 140 Z"
              fill="currentColor"
            />
            <polygon points="48,38 18,118 78,118" fill="currentColor" />
            <polygon points="48,22 24,78 72,78" fill="currentColor" />
            <polygon points="118,58 94,122 142,122" fill="currentColor" opacity="0.8" />
            <polygon points="118,44 100,90 136,90" fill="currentColor" opacity="0.8" />
          </svg>
          <svg
            viewBox="0 0 320 140"
            className="absolute bottom-0 right-0 h-24 w-64 text-accent-teal opacity-[0.07] dark:opacity-[0.11] sm:h-32 sm:w-80"
          >
            <path d="M0 140 Q120 96 240 116 Q300 98 320 112 L320 140 Z" fill="currentColor" />
            <polygon points="248,36 218,118 278,118" fill="currentColor" />
            <polygon points="248,20 225,78 271,78" fill="currentColor" />
            <polygon points="190,66 168,120 212,120" fill="currentColor" opacity="0.75" />
          </svg>
        </>
      )}

      {(activeSeason === 'tet' || activeSeason === 'spring') && (
        <svg
          viewBox="0 0 320 180"
          className="absolute right-0 top-10 h-44 w-72 opacity-[0.12] dark:opacity-[0.16]"
        >
          <path
            d="M320 20 Q230 50 175 95 T70 150"
            fill="none"
            stroke="#78350f"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <path
            d="M230 55 Q195 30 155 32"
            fill="none"
            stroke="#78350f"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          {[
            [260, 42],
            [218, 66],
            [176, 36],
            [184, 90],
            [132, 118],
            [82, 146],
            [154, 34],
          ].map(([cx, cy], idx) => (
            <circle
              key={idx}
              cx={cx}
              cy={cy}
              r={idx % 2 === 0 ? 7 : 5}
              fill={activeSeason === 'tet' && idx % 3 === 0 ? '#eab308' : '#f472b6'}
            />
          ))}
        </svg>
      )}

      {activeSeason === 'mid-autumn' && (
        <svg
          viewBox="0 0 260 200"
          className="absolute right-6 top-16 h-44 w-56 opacity-[0.11] dark:opacity-[0.16]"
        >
          <circle cx="170" cy="70" r="46" fill="#facc15" />
          <path
            d="M70 110 Q110 92 150 110 Q190 128 240 105"
            fill="none"
            stroke="#f5d061"
            strokeWidth="5"
            strokeLinecap="round"
            opacity="0.55"
          />
          <path
            d="M110 138 Q145 124 185 138"
            fill="none"
            stroke="#f5d061"
            strokeWidth="3.5"
            strokeLinecap="round"
            opacity="0.4"
          />
        </svg>
      )}

      {activeSeason === 'halloween' && (
        <svg
          viewBox="0 0 260 200"
          className="absolute bottom-0 right-0 h-44 w-56 opacity-[0.1] dark:opacity-[0.16]"
        >
          <circle cx="185" cy="95" r="44" fill="#fb923c" />
          <path
            d="M260 200 L185 140 L165 110 M185 140 L215 112 M185 140 L130 165"
            fill="none"
            stroke="#1e1b4b"
            strokeWidth="5"
            strokeLinecap="round"
          />
        </svg>
      )}

      {activeSeason === 'autumn' && (
        <svg
          viewBox="0 0 280 160"
          className="absolute bottom-0 right-0 h-36 w-64 opacity-[0.09] dark:opacity-[0.14]"
        >
          <path
            d="M280 140 Q200 105 140 118 T20 96"
            fill="none"
            stroke="#92400e"
            strokeWidth="2.5"
          />
          {[
            [230, 118, '#ea580c'],
            [185, 108, '#d97706'],
            [135, 120, '#b45309'],
            [86, 108, '#ea580c'],
            [40, 96, '#d97706'],
          ].map(([cx, cy, color], idx) => (
            <ellipse
              key={idx}
              cx={Number(cx)}
              cy={Number(cy)}
              rx="9"
              ry="5"
              fill={String(color)}
              transform={`rotate(${idx * 25 - 20} ${cx} ${cy})`}
            />
          ))}
        </svg>
      )}
    </div>
  )
}
