/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        primary: {
          DEFAULT: 'rgb(var(--color-primary) / <alpha-value>)',
          active: 'rgb(var(--color-primary-hover) / <alpha-value>)',
          hover: 'rgb(var(--color-primary-hover) / <alpha-value>)',
          disabled: '#e6dfd8',
          50: '#faf9f5',
          100: '#e6dfd8',
          500: 'rgb(var(--color-primary) / <alpha-value>)',
          600: 'rgb(var(--color-primary-hover) / <alpha-value>)',
          700: 'rgb(var(--color-primary-hover) / <alpha-value>)',
        },
        ink: {
          DEFAULT: '#141413',
          strong: '#252523',
          body: '#3d3d3a',
          muted: '#6c6a64',
          'muted-soft': '#8e8b82',
        },
        canvas: {
          DEFAULT: 'rgb(var(--color-canvas) / <alpha-value>)',
          soft: 'rgb(var(--color-canvas-soft) / <alpha-value>)',
          card: 'rgb(var(--color-canvas-card) / <alpha-value>)',
          strong: 'rgb(var(--color-canvas-strong) / <alpha-value>)',
        },
        dark: {
          DEFAULT: 'rgb(var(--color-dark) / <alpha-value>)',
          elevated: 'rgb(var(--color-dark-elevated) / <alpha-value>)',
          soft: 'rgb(var(--color-dark-soft) / <alpha-value>)',
        },
        hairline: {
          DEFAULT: 'rgb(var(--color-hairline) / <alpha-value>)',
          soft: 'rgb(var(--color-hairline-soft) / <alpha-value>)',
        },
        success: '#5db872',
        warning: '#d4a017',
        error: '#c64545',
        accent: {
          teal: 'rgb(var(--color-accent-a) / <alpha-value>)',
          amber: 'rgb(var(--color-accent-b) / <alpha-value>)',
        }
      },
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
        serif: ['"Cormorant Garamond"', 'Tiempos Headline', 'Garamond', '"Times New Roman"', 'serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      borderRadius: {
        xs: '4px',
        sm: '6px',
        md: '8px',
        lg: '12px',
        xl: '16px',
      },
    },
  },
  plugins: [],
}
