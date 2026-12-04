import { BookActionsDialog } from '@/components/library/book-actions-dialog';
import { BookCard } from '@/components/library/book-card';
import { EmptyState } from '@/components/library/empty-state';
import { FilterBar, type FileTypeFilter, type GenreFilter } from '@/components/library/filter-bar';
import { ThemeToggle } from '@/components/theme-toggle';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { formatFileSize } from '@/lib/library/format';
import { useLibrary } from '@/lib/library/library-provider';
import { cn } from '@/lib/utils';
import { useFocusEffect, useRouter } from 'expo-router';
import { AlertCircle, CheckCircle2, Plus, Search, Settings, X } from 'lucide-react-native';
import * as React from 'react';
import { ActivityIndicator, FlatList, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export default function LibraryScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const {
    books,
    genres,
    isLoading,
    isImporting,
    loadError,
    notice,
    importBooks,
    changeGenre,
    renameBook,
    removeBook,
    refresh,
    dismissNotice,
  } = useLibrary();

  // Reading and translating happen on other screens; coming back here shows
  // the new reading progress and translation coverage without a relaunch.
  useFocusEffect(
    React.useCallback(() => {
      void refresh();
    }, [refresh])
  );

  const [query, setQuery] = React.useState('');
  const deferredQuery = React.useDeferredValue(query);
  const [fileType, setFileType] = React.useState<FileTypeFilter>('all');
  const [genre, setGenre] = React.useState<GenreFilter>('all');
  const [actionBookId, setActionBookId] = React.useState<string | null>(null);

  const actionBook = React.useMemo(
    () => books.find((book) => book.id === actionBookId) ?? null,
    [books, actionBookId]
  );

  React.useEffect(() => {
    if (genre !== 'all' && !genres.includes(genre)) {
      setGenre('all');
    }
  }, [genre, genres]);

  const filteredBooks = React.useMemo(() => {
    const normalizedQuery = deferredQuery.trim().toLowerCase();

    return books.filter((book) => {
      if (fileType !== 'all' && book.fileType !== fileType) {
        return false;
      }

      if (genre !== 'all' && book.genre !== genre) {
        return false;
      }

      if (normalizedQuery.length === 0) {
        return true;
      }

      return (
        book.title.toLowerCase().includes(normalizedQuery) ||
        book.fileName.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [books, deferredQuery, fileType, genre]);

  const totalSize = React.useMemo(
    () => books.reduce((total, book) => total + book.fileSize, 0),
    [books]
  );

  function resetFilters() {
    setQuery('');
    setFileType('all');
    setGenre('all');
  }

  return (
    <View className="bg-background flex-1">
      <View className="border-border bg-background border-b" style={{ paddingTop: insets.top }}>
        <View className="flex-row items-start justify-between gap-3 px-4 pt-3 pb-3">
          <View className="flex-1">
            <Text className="text-2xl font-semibold tracking-tight">Library</Text>
            <Text className="text-muted-foreground mt-0.5 text-xs">
              {books.length > 0
                ? `${books.length} buku · ${formatFileSize(totalSize)}`
                : 'Koleksi pribadimu'}
            </Text>
          </View>

          <View className="flex-row items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full"
              accessibilityLabel="Pengaturan AI provider"
              onPress={() => router.push('/settings/ai-provider')}>
              <Icon as={Settings} className="size-5" />
            </Button>
            <ThemeToggle />
            <Button size="sm" onPress={importBooks} disabled={isImporting}>
              <Icon as={Plus} className="size-4" />
              <Text>{isImporting ? 'Mengimpor' : 'Import'}</Text>
            </Button>
          </View>
        </View>

        <View className="px-4 pb-3">
          <View className="relative justify-center">
            <View className="absolute left-3 z-10" pointerEvents="none">
              <Icon as={Search} className="text-muted-foreground size-4" />
            </View>
            <Input
              value={query}
              onChangeText={setQuery}
              placeholder="Cari judul buku..."
              className="pr-9 pl-9"
              returnKeyType="search"
              autoCorrect={false}
            />
            {query.length > 0 ? (
              <Pressable
                className="active:bg-accent absolute right-2 z-10 h-7 w-7 items-center justify-center rounded-full"
                onPress={() => setQuery('')}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Hapus pencarian">
                <Icon as={X} className="text-muted-foreground size-4" />
              </Pressable>
            ) : null}
          </View>
        </View>

        <FilterBar
          fileType={fileType}
          onFileTypeChange={setFileType}
          genres={genres}
          genre={genre}
          onGenreChange={setGenre}
        />
      </View>

      {notice ? (
        <View
          className={cn(
            'mx-4 mt-3 flex-row items-start gap-2 rounded-md border px-3 py-2',
            notice.kind === 'error'
              ? 'border-destructive/30 bg-destructive/10'
              : 'border-border bg-muted'
          )}>
          <Icon
            as={notice.kind === 'error' ? AlertCircle : CheckCircle2}
            className={cn(
              'mt-0.5 size-4',
              notice.kind === 'error' ? 'text-destructive' : 'text-muted-foreground'
            )}
          />
          <Text className="flex-1 text-xs leading-4">{notice.message}</Text>
          <Pressable
            onPress={dismissNotice}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Tutup notifikasi">
            <Icon as={X} className="text-muted-foreground size-3.5" />
          </Pressable>
        </View>
      ) : null}

      {loadError ? (
        <View className="border-destructive/30 bg-destructive/10 mx-4 mt-3 rounded-md border px-3 py-2">
          <Text className="text-destructive text-xs leading-4">
            Database gagal dimuat: {loadError}
          </Text>
        </View>
      ) : null}

      {isLoading ? (
        <View className="flex-1 items-center justify-center gap-3">
          <ActivityIndicator color="#8b8b8b" />
          <Text className="text-muted-foreground text-sm">Memuat perpustakaan...</Text>
        </View>
      ) : (
        <FlatList
          data={filteredBooks}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <BookCard
              book={item}
              onPress={() => router.push({ pathname: '/book/[id]', params: { id: item.id } })}
              onOpenActions={() => setActionBookId(item.id)}
            />
          )}
          ItemSeparatorComponent={ListSeparator}
          ListEmptyComponent={
            <EmptyState
              variant={books.length === 0 ? 'library' : 'search'}
              isImporting={isImporting}
              onImport={importBooks}
              onResetFilters={resetFilters}
            />
          }
          contentContainerStyle={{
            flexGrow: 1,
            paddingHorizontal: 16,
            paddingTop: 12,
            paddingBottom: insets.bottom + 24,
          }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
        />
      )}

      <BookActionsDialog
        book={actionBook}
        open={actionBook !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setActionBookId(null);
          }
        }}
        onSaveGenre={changeGenre}
        onSaveTitle={renameBook}
        onDelete={async (id) => {
          await removeBook(id);
          setActionBookId(null);
        }}
      />
    </View>
  );
}

function ListSeparator() {
  return <View className="h-2.5" />;
}
