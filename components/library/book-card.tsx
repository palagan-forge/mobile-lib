import { Badge } from '@/components/ui/badge';
import { BookThumbnail } from '@/components/library/book-thumbnail';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { fileTypeLabel, formatFileSize } from '@/lib/library/format';
import type { Book } from '@/lib/library/types';
import { MoreVertical } from 'lucide-react-native';
import * as React from 'react';
import { Pressable, View } from 'react-native';

type BookCardProps = {
  book: Book;
  onPress: () => void;
  onOpenActions: () => void;
};

function BookCardComponent({ book, onPress, onOpenActions }: BookCardProps) {
  const fileLabel = fileTypeLabel(book.fileType, book.fileName);
  const readLabel = !book.lastPosition
    ? 'Belum dibaca'
    : book.progressPercent >= 1
      ? `${Math.round(book.progressPercent)}% dibaca`
      : 'Lanjut membaca';
  const translationLabel =
    book.translatedSections > 0 && book.translationSpan && book.translationSpan > 0
      ? `Terjemahan ~${Math.min(100, Math.round((book.translatedSections / book.translationSpan) * 100))}%`
      : null;

  return (
    <View className="border-border bg-card flex-row items-center gap-2 rounded-xl border p-3">
      <Pressable
        className="flex-1 flex-row items-center gap-3 active:opacity-70"
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${book.title}, ${fileLabel}, ${readLabel}`}>
        <BookThumbnail
          uri={book.thumbnailUri}
          className="h-16 w-12 shrink-0 rounded-md"
          iconClassName="text-muted-foreground size-5"
        />

        <View className="flex-1 gap-1.5">
          <Text className="text-base leading-5 font-medium" numberOfLines={2}>
            {book.title}
          </Text>

          <View className="flex-row flex-wrap items-center gap-1.5">
            <Badge variant="secondary" className="px-1.5 py-0">
              <Text className="text-xs font-semibold">{fileLabel}</Text>
            </Badge>
            <Badge variant="outline" className="px-1.5 py-0">
              <Text className="text-xs">{book.genre}</Text>
            </Badge>
            <Text className="text-muted-foreground text-xs">{formatFileSize(book.fileSize)}</Text>
          </View>

          <Text className="text-muted-foreground text-xs">
            {readLabel}
            {translationLabel ? ` · ${translationLabel}` : ''}
          </Text>
        </View>
      </Pressable>

      <Button
        variant="ghost"
        size="icon"
        accessibilityLabel={`Aksi untuk ${book.title}`}
        onPress={onOpenActions}>
        <Icon as={MoreVertical} className="text-muted-foreground size-4" />
      </Button>
    </View>
  );
}

export const BookCard = React.memo(BookCardComponent);
