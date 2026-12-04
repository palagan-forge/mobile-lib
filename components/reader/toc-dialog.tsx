import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { tocEntryPage } from '@/lib/reader/navigation';
import type { ReaderTocEntry } from '@/lib/reader/types';
import { cn } from '@/lib/utils';
import { List } from 'lucide-react-native';
import * as React from 'react';
import { Pressable, ScrollView, View } from 'react-native';

type TocDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  toc: readonly ReaderTocEntry[];
  /** Index into `toc` of the chapter on screen, or -1 when none matches. */
  activeIndex: number;
  onPick: (entry: ReaderTocEntry) => void;
};

/** Nested chapters are indented by this much per level; deeper levels all look the same. */
const INDENT_PER_DEPTH = 16;
const MAX_INDENT_DEPTH = 6;
/** Keeps the active chapter clear of the top edge when the list opens on it. */
const ACTIVE_TOP_OFFSET = 60;

export function TocDialog({ open, onOpenChange, toc, activeIndex, onPick }: TocDialogProps) {
  const scrollRef = React.useRef<React.ComponentRef<typeof ScrollView>>(null);
  // Set from the active row's layout so the list can open scrolled to the
  // chapter being read; long outlines would otherwise always start at page one.
  const [activeTop, setActiveTop] = React.useState<number | null>(null);

  React.useEffect(() => {
    if (!open) {
      setActiveTop(null);
    }
  }, [open]);

  React.useEffect(() => {
    if (open && activeTop != null) {
      scrollRef.current?.scrollTo({
        y: Math.max(0, activeTop - ACTIVE_TOP_OFFSET),
        animated: false,
      });
    }
  }, [open, activeTop]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-full p-0">
        <ScrollView
          ref={scrollRef}
          style={{ flexShrink: 1 }}
          contentContainerStyle={{ gap: 4, padding: 24 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <DialogHeader className="pb-2">
            <DialogTitle className="pr-6">Daftar Isi</DialogTitle>
            <DialogDescription>
              {toc.length > 0
                ? `${toc.length} entri · ketuk untuk melompat ke bagian itu`
                : 'Buku ini tidak memiliki daftar isi.'}
            </DialogDescription>
          </DialogHeader>

          {toc.length === 0 ? (
            <View className="border-border items-center gap-2 rounded-lg border border-dashed px-4 py-6">
              <Icon as={List} className="text-muted-foreground size-5" />
              <Text className="text-muted-foreground text-center text-sm">
                File ini tidak menyimpan daftar isi, jadi tidak ada bab yang bisa dibuka langsung.
              </Text>
            </View>
          ) : (
            toc.map((entry, index) => {
              const isActive = index === activeIndex;
              const page = tocEntryPage(entry);

              return (
                <Pressable
                  key={`${entry.href}-${index}`}
                  onPress={() => onPick(entry)}
                  onLayout={
                    isActive ? (event) => setActiveTop(event.nativeEvent.layout.y) : undefined
                  }
                  className={cn('active:bg-accent rounded-md py-2.5 pr-3', isActive && 'bg-accent')}
                  style={{
                    paddingLeft: 12 + Math.min(entry.depth, MAX_INDENT_DEPTH) * INDENT_PER_DEPTH,
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Buka ${entry.label || 'bagian ini'}`}
                  accessibilityState={{ selected: isActive }}>
                  <View className="flex-row items-center gap-3">
                    <Text
                      className={cn(
                        'flex-1 text-sm leading-5',
                        entry.depth === 0 && 'font-medium',
                        isActive && 'text-primary'
                      )}
                      numberOfLines={2}>
                      {entry.label || 'Tanpa judul'}
                    </Text>
                    {page != null ? (
                      <Text className="text-muted-foreground text-xs tabular-nums">H. {page}</Text>
                    ) : null}
                  </View>
                </Pressable>
              );
            })
          )}
        </ScrollView>
      </DialogContent>
    </Dialog>
  );
}
