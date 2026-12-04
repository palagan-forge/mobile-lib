import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { describeSearchResult } from '@/lib/reader/navigation';
import type { ReaderSearchResult } from '@/lib/reader/types';
import { ChevronRight, Search, SearchX, X } from 'lucide-react-native';
import * as React from 'react';
import { ActivityIndicator, Keyboard, Pressable, ScrollView, View } from 'react-native';

/** Shorter queries are refused by the reader runtime. */
export const MIN_SEARCH_LENGTH = 2;
/** The runtime stops at this many hits, so a full list is always a prefix. */
export const SEARCH_RESULT_CAP = 200;

type SearchDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The query the listed results answer to; null before the first search. */
  committedQuery: string | null;
  isSearching: boolean;
  results: ReaderSearchResult[];
  onSearch: (query: string) => void;
  onPick: (result: ReaderSearchResult, index: number) => void;
};

export function SearchDialog({
  open,
  onOpenChange,
  committedQuery,
  isSearching,
  results,
  onSearch,
  onPick,
}: SearchDialogProps) {
  const [draft, setDraft] = React.useState('');
  const committedQueryRef = React.useRef(committedQuery);
  committedQueryRef.current = committedQuery;

  // Only when opening: a result arriving later must not overwrite what the
  // user has started typing since submitting.
  React.useEffect(() => {
    if (open) {
      setDraft(committedQueryRef.current ?? '');
    }
  }, [open]);

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      setDraft('');
      Keyboard.dismiss();
    }

    onOpenChange(nextOpen);
  }

  function handleSubmit() {
    const query = draft.trim();

    if (query.length < MIN_SEARCH_LENGTH || isSearching) {
      return;
    }

    // Get the keyboard out of the way of the result list.
    Keyboard.dismiss();
    onSearch(query);
  }

  const canSubmit = !isSearching && draft.trim().length >= MIN_SEARCH_LENGTH;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-full gap-0 p-0">
        <View className="gap-4 p-6 pb-4">
          <DialogHeader>
            <DialogTitle className="pr-6">Cari di buku</DialogTitle>
            <DialogDescription>
              Seluruh buku dicari; hasilnya ditandai di halamannya.
            </DialogDescription>
          </DialogHeader>

          <View className="flex-row items-center gap-2">
            <View className="flex-1">
              <Input
                value={draft}
                onChangeText={setDraft}
                onSubmitEditing={handleSubmit}
                autoFocus
                returnKeyType="search"
                placeholder="Ketik kata atau frasa..."
                className="pr-9"
              />
              {draft.length > 0 ? (
                <Pressable
                  onPress={() => setDraft('')}
                  className="absolute top-0 right-0 bottom-0 justify-center px-3"
                  accessibilityRole="button"
                  accessibilityLabel="Hapus kata yang diketik">
                  <Icon as={X} className="text-muted-foreground size-4" />
                </Pressable>
              ) : null}
            </View>
            <Button onPress={handleSubmit} disabled={!canSubmit}>
              <Text>Cari</Text>
            </Button>
          </View>
        </View>

        <ScrollView
          style={{ flexShrink: 1 }}
          contentContainerStyle={{ gap: 8, paddingHorizontal: 24, paddingBottom: 24 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          {isSearching ? (
            <View className="flex-row items-center justify-center gap-2 py-6">
              <ActivityIndicator />
              <Text className="text-muted-foreground text-sm" numberOfLines={1}>
                Mencari &quot;{committedQuery}&quot;...
              </Text>
            </View>
          ) : results.length > 0 ? (
            <>
              <Text className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                {results.length >= SEARCH_RESULT_CAP
                  ? `${results.length} hasil pertama`
                  : `${results.length} hasil`}
              </Text>
              {results.map((result, index) => (
                <Pressable
                  key={`${result.cfi}-${index}`}
                  onPress={() => onPick(result, index)}
                  className="border-border bg-card active:bg-accent gap-1 rounded-lg border p-3"
                  accessibilityRole="button"
                  accessibilityLabel={`Buka hasil: ${result.excerpt}`}>
                  <Text className="text-primary text-xs font-medium" numberOfLines={1}>
                    {describeSearchResult(result)}
                  </Text>
                  <Text className="text-sm leading-5" numberOfLines={3}>
                    {result.excerpt}
                  </Text>
                </Pressable>
              ))}
            </>
          ) : committedQuery ? (
            <View className="border-border items-center gap-2 rounded-lg border border-dashed px-4 py-6">
              <Icon as={SearchX} className="text-muted-foreground size-5" />
              <Text className="text-muted-foreground text-center text-sm">
                Tidak ada hasil untuk &quot;{committedQuery}&quot;.
              </Text>
            </View>
          ) : (
            <View className="items-center gap-2 py-4">
              <Icon as={Search} className="text-muted-foreground size-5" />
              <Text className="text-muted-foreground text-center text-sm">
                Ketik minimal {MIN_SEARCH_LENGTH} huruf, lalu tekan Cari.
              </Text>
            </View>
          )}
        </ScrollView>
      </DialogContent>
    </Dialog>
  );
}
