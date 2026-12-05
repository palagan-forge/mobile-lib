import type { ImageSize, ImageStyle } from '@/lib/ai/types';
import { readSetting, SETTING_KEYS, writeSetting } from '@/lib/db/settings';
import { DEFAULT_IMAGE_SIZE, DEFAULT_IMAGE_STYLE } from '@/lib/image/prompt';

const IMAGE_SIZES: ImageSize[] = ['portrait', 'square', 'landscape'];
const IMAGE_STYLES: ImageStyle[] = ['photoreal', 'watercolor', 'comic', 'noir', 'fantasy'];

export type ImageSettings = {
  /** Image model id; empty until the reader picks one. */
  model: string;
  size: ImageSize;
  style: ImageStyle;
};

function toSize(value: unknown): ImageSize {
  return IMAGE_SIZES.includes(value as ImageSize) ? (value as ImageSize) : DEFAULT_IMAGE_SIZE;
}

function toStyle(value: unknown): ImageStyle {
  return IMAGE_STYLES.includes(value as ImageStyle) ? (value as ImageStyle) : DEFAULT_IMAGE_STYLE;
}

export async function readImageSettings(): Promise<ImageSettings> {
  const [model, size, style] = await Promise.all([
    readSetting<string>(SETTING_KEYS.imageModel),
    readSetting<string>(SETTING_KEYS.imageSize),
    readSetting<string>(SETTING_KEYS.imageStyle),
  ]);

  return {
    model: model ?? '',
    size: toSize(size),
    style: toStyle(style),
  };
}

export async function writeImageModel(model: string): Promise<void> {
  await writeSetting(SETTING_KEYS.imageModel, model.trim());
}

export async function writeImageSize(size: ImageSize): Promise<void> {
  await writeSetting(SETTING_KEYS.imageSize, size);
}

export async function writeImageStyle(style: ImageStyle): Promise<void> {
  await writeSetting(SETTING_KEYS.imageStyle, style);
}
