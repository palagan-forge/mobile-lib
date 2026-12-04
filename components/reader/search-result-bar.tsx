import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { ChevronLeft, ChevronRight, X } from 'lucide-react-native';
import { View } from 'react-native';

type SearchResultBarProps = {
  query: string;
  /** Zero-based index of the hit on screen, or -1 until one is picked. */
  index: number;
  total: number;
  isSearching: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClear: () => void;
};

function describe(query: string, index: number, total: number, isSearching: boolean): string {
  if (isSearching) {
    return `"${query}" · mencari...`;
  }

  if (index >= 0) {
    return `"${query}" · ${index + 1}/${total}`;
  }

  return `"${query}" · ${total} hasil`;
}

/**
 * Sits above the page for as long as a search is active: walks through the
 * hits in order and clears the marks when closed.
 */
export function SearchResultBar({
  query,
  index,
  total,
  isSearching,
  onPrev,
  onNext,
  onClear,
}: SearchResultBarProps) {
  const canStep = !isSearching && total > 1;

  return (
    <View className="border-border bg-background flex-row items-center gap-1 border-b px-2 py-1">
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8"
        accessibilityLabel="Tutup pencarian"
        onPress={onClear}>
        <Icon as={X} className="size-4" />
      </Button>
      <Text className="text-muted-foreground flex-1 text-center text-xs" numberOfLines={1}>
        {describe(query, index, total, isSearching)}
      </Text>
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8"
        accessibilityLabel="Hasil sebelumnya"
        disabled={!canStep}
        onPress={onPrev}>
        <Icon as={ChevronLeft} className="size-4" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8"
        accessibilityLabel="Hasil berikutnya"
        disabled={!canStep}
        onPress={onNext}>
        <Icon as={ChevronRight} className="size-4" />
      </Button>
    </View>
  );
}
