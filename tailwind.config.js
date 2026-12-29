/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // Canonical Swiss Precision semantic tokens (OKLCH LCH channels for Tailwind v3 opacity modifiers)
        ground: 'oklch(var(--surface-ground-lch) / <alpha-value>)',
        rail: 'oklch(var(--surface-rail-lch) / <alpha-value>)',
        panel: 'oklch(var(--surface-panel-lch) / <alpha-value>)',
        subtle: 'oklch(var(--surface-subtle-lch) / <alpha-value>)',
        active: 'oklch(var(--surface-active-lch) / <alpha-value>)',
        line: {
          DEFAULT: 'oklch(var(--border-subtle-lch) / <alpha-value>)',
          strong: 'oklch(var(--border-strong-lch) / <alpha-value>)',
        },
        ink: {
          DEFAULT: 'oklch(var(--ink-primary-lch) / <alpha-value>)',
          strong: 'oklch(var(--ink-primary-lch) / <alpha-value>)',
          body: 'oklch(var(--ink-body-lch) / <alpha-value>)',
          muted: 'oklch(var(--ink-muted-lch) / <alpha-value>)',
          faint: 'oklch(var(--ink-faint-lch) / <alpha-value>)',
          'muted-soft': 'oklch(var(--ink-faint-lch) / <alpha-value>)',
        },
        accent: {
          DEFAULT: 'oklch(var(--accent-lch) / <alpha-value>)',
          hover: 'oklch(var(--accent-hover-lch) / <alpha-value>)',
          text: 'oklch(var(--accent-text-lch) / <alpha-value>)',
          soft: 'oklch(var(--accent-soft-lch) / <alpha-value>)',
          ink: 'oklch(var(--accent-ink-lch) / <alpha-value>)',
        },
        brass: {
          DEFAULT: 'oklch(var(--brass-lch) / <alpha-value>)',
          soft: 'oklch(var(--brass-soft-lch) / <alpha-value>)',
        },
        status: {
          ok: 'oklch(var(--status-ok-lch) / <alpha-value>)',
          'ok-soft': 'oklch(var(--status-ok-soft-lch) / <alpha-value>)',
          warn: 'oklch(var(--status-warn-lch) / <alpha-value>)',
          'warn-soft': 'oklch(var(--status-warn-soft-lch) / <alpha-value>)',
          err: 'oklch(var(--status-err-lch) / <alpha-value>)',
          'err-soft': 'oklch(var(--status-err-soft-lch) / <alpha-value>)',
          info: 'oklch(var(--status-info-lch) / <alpha-value>)',
          'info-soft': 'oklch(var(--status-info-soft-lch) / <alpha-value>)',
        },
      },
      fontFamily: {
        display: ['"Oswald"', '"Plus Jakarta Sans"', 'sans-serif'],
        sans: ['"Plus Jakarta Sans"', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'Roboto', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      borderRadius: {
        xs: '4px',
        sm: '5px',
        md: '6px',
        lg: '8px',
        xl: '12px',
        '2xl': '14px',
      },
      boxShadow: {
        popover: 'var(--shadow-popover)',
        overlay: 'var(--shadow-overlay)',
      },
    },
  },
  plugins: [],
}
