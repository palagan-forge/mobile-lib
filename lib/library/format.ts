import type { BookFileType } from './types';

export const UNCATEGORIZED_GENRE = 'Uncategorized';

export const PRESET_GENRES = [
  'Fantasy',
  'Romance',
  'Sci-Fi',
  'Mystery',
  'Non-Fiction',
  'Thriller',
  'Biography',
  'Self-Help',
  'Poetry',
  'History',
] as const;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

const MIME_FILE_TYPES: Record<string, BookFileType> = {
  'application/pdf': 'pdf',
  'application/epub+zip': 'epub',
};

export function extensionOf(fileName: string): string {
  const dotIndex = fileName.lastIndexOf('.');

  if (dotIndex <= 0 || dotIndex === fileName.length - 1) {
    return '';
  }

  return fileName.slice(dotIndex + 1).toLowerCase();
}

export function detectFileType(fileName: string, mimeType?: string | null): BookFileType {
  const extension = extensionOf(fileName);

  if (extension === 'pdf' || extension === 'epub') {
    return extension;
  }

  const mime = mimeType?.toLowerCase();
  return (mime && MIME_FILE_TYPES[mime]) || 'other';
}

/**
 * Human-readable file type for badges. Falls back to the real extension for
 * "other" documents (e.g. DOCX) so the library stays informative.
 */
export function fileTypeLabel(fileType: BookFileType, fileName: string): string {
  if (fileType === 'pdf' || fileType === 'epub') {
    return fileType.toUpperCase();
  }

  const extension = extensionOf(fileName);
  return extension.length > 0 ? extension.toUpperCase().slice(0, 6) : 'FILE';
}

export function titleFromFileName(fileName: string): string {
  const withoutExtension = fileName.replace(/\.[^./\\]+$/, '');
  const normalized = withoutExtension.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();

  return normalized.length > 0 ? normalized : 'Tanpa Judul';
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 KB';
  }

  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  const rounded = index === 0 || value >= 10 ? Math.round(value) : Number(value.toFixed(1));

  return `${rounded} ${units[index]}`;
}

export function formatDate(timestamp: number): string {
  const date = new Date(timestamp);

  if (Number.isNaN(date.getTime())) {
    return '-';
  }

  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}
