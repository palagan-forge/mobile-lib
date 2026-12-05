import type { ImageSize, ImageStyle } from '@/lib/ai/types';
import { plainText } from '@/lib/translate/markup';

/** Pixel size asked of the provider per framing. Portrait is the default. */
export const IMAGE_SIZE_PIXELS: Record<ImageSize, string> = {
  portrait: '1024x1536',
  square: '1024x1024',
  landscape: '1536x1024',
};

export const IMAGE_SIZE_OPTIONS: { value: ImageSize; label: string; hint: string }[] = [
  { value: 'portrait', label: 'Potret', hint: '3:4 · cocok untuk ilustrasi buku' },
  { value: 'square', label: 'Persegi', hint: '1:1 · adegan atau karakter' },
  { value: 'landscape', label: 'Lanskap', hint: '3:2 · pemandangan' },
];

export const DEFAULT_IMAGE_SIZE: ImageSize = 'portrait';

/** What each style asks the model for, in the prompt's own words. */
export const IMAGE_STYLE_PROMPTS: Record<ImageStyle, string> = {
  photoreal: 'a realistic, cinematic photograph with natural light',
  watercolor: 'a soft watercolor painting with visible paper texture',
  comic: 'a clean comic-book illustration with inked lines and flat colour',
  noir: 'a high-contrast black and white noir illustration',
  fantasy: 'a painterly fantasy illustration with dramatic lighting',
};

export const IMAGE_STYLE_OPTIONS: { value: ImageStyle; label: string }[] = [
  { value: 'photoreal', label: 'Realistis' },
  { value: 'watercolor', label: 'Cat air' },
  { value: 'comic', label: 'Komik' },
  { value: 'noir', label: 'Noir' },
  { value: 'fantasy', label: 'Fantasi' },
];

export const DEFAULT_IMAGE_STYLE: ImageStyle = 'fantasy';

export type IllustrationPromptInput = {
  /** The passage the picture illustrates, with markup or plain. */
  quote: string;
  bookTitle: string;
  /** Chapter label, when the reader knows it. */
  chapter?: string | null;
  style: ImageStyle;
  /** Free text the reader adds when the passage alone is not enough. */
  extra?: string | null;
};

/**
 * Builds the prompt for an illustration. English works markedly better with
 * image models, so only the passage itself stays in the book's language. The
 * prompt forbids lettering on purpose: models render text as garbled glyphs.
 */
export function buildIllustrationPrompt({
  quote,
  bookTitle,
  chapter,
  style,
  extra,
}: IllustrationPromptInput): string {
  const passage = plainText(quote).replace(/\s+/g, ' ').trim();
  const setting = chapter ? ` from the chapter "${chapter}"` : '';
  const direction = extra?.replace(/\s+/g, ' ').trim();

  const lines = [
    `Illustrate this scene from the book "${bookTitle}"${setting}.`,
    `The scene: ${passage}`,
    `Render it as ${IMAGE_STYLE_PROMPTS[style]}.`,
  ];

  if (direction) {
    // The reader's own words win over the model's reading of the passage.
    lines.push(`Also follow this direction from the reader: ${direction.slice(0, 600)}.`);
  }

  lines.push(
    'Keep the characters and setting faithful to the passage.',
    'Do not add any text, lettering, captions, signatures or watermarks.',
    'The image is decorative: no borders and no frames.'
  );

  return lines.join('\n');
}
