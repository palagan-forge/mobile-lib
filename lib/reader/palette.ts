import type { ReaderPalette } from '@/lib/reader/types';

export const READER_PALETTES: Record<'light' | 'dark', ReaderPalette> = {
  light: {
    bg: '#ffffff',
    fg: '#1a1a1a',
    accent: '#4c6ef5',
    dark: false,
    tone: 'plain',
  },
  dark: {
    bg: '#0a0a0a',
    fg: '#e8e8e8',
    accent: '#91a7ff',
    dark: true,
    tone: 'invert',
  },
};
