/** Satya's palette (renderer/src/shared/tokens.ts) + warm summit accents (peach → orange). */
export const C = {
  paper: '#FBF8F3',
  paper2: '#F3EEE6',
  card: '#FFFCF7',
  ink: '#2A2238',
  muted: '#6B6478',
  line: 'rgba(42,34,56,0.10)',
  night: '#1C1828',
  night2: '#2A2438',
  teal: '#1FB5A3',
  amber: '#FFB020',
  coral: '#FF6B5E',
  lavender: '#9C8CFF',
  green: '#3CCB7F',
  caramel: '#E9B783',
  // summit warmth: used sparingly (glows, kickers, progress)
  peach: '#F8D2B0',
  orange: '#EE6B2F',
  ember: '#D9481C',
} as const

export const FONT = {
  display: '"Inter Display", Inter, system-ui, sans-serif',
  sans: 'Inter, system-ui, sans-serif',
  mono: '"JetBrains Mono", "DejaVu Sans Mono", monospace',
} as const

export const W = 1920
export const H = 1080
