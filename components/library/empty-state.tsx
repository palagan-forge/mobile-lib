import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { BookOpen, Plus, SearchX } from 'lucide-react-native';
import { View } from 'react-native';

type EmptyStateProps = {
  variant: 'library' | 'search';
  isImporting: boolean;
  onImport: () => void;
  onResetFilters: () => void;
};

export function EmptyState({ variant, isImporting, onImport, onResetFilters }: EmptyStateProps) {
  const isEmptyLibrary = variant === 'library';

  return (
    <View className="flex-1 items-center justify-center gap-4 px-8 py-16">
      <View className="border-border bg-muted h-16 w-16 items-center justify-center rounded-full border">
        <Icon as={isEmptyLibrary ? BookOpen : SearchX} className="text-muted-foreground size-7" />
      </View>

      <View className="items-center gap-1.5">
        <Text className="text-lg font-semibold">
          {isEmptyLibrary ? 'Perpustakaan masih kosong' : 'Buku tidak ditemukan'}
        </Text>
        <Text className="text-muted-foreground text-center text-sm leading-5">
          {isEmptyLibrary
            ? 'Import file PDF, EPUB, atau dokumen lain dari penyimpanan HP untuk mulai membangun koleksimu.'
            : 'Coba kata kunci lain atau reset filter tipe file dan genre.'}
        </Text>
      </View>

      {isEmptyLibrary ? (
        <Button onPress={onImport} disabled={isImporting}>
          <Icon as={Plus} className="size-4" />
          <Text>{isImporting ? 'Mengimpor...' : 'Import buku pertama'}</Text>
        </Button>
      ) : (
        <Button variant="outline" onPress={onResetFilters}>
          <Text>Reset pencarian & filter</Text>
        </Button>
      )}
    </View>
  );
}
