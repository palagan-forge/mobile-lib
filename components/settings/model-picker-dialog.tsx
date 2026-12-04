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
import { cn } from '@/lib/utils';
import { Check, Search } from 'lucide-react-native';
import * as React from 'react';
import { Pressable, ScrollView, View } from 'react-native';

/** Keeps the selected model clear of the top edge when the list opens on it. */
const SELECTED_TOP_OFFSET = 60;

type ModelPickerDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The provider's model ids as its catalogue lists them. */
  models: readonly string[];
  selected: string;
  /** Named in the title, so the reader knows whose catalogue this is. */
  providerLabel: string;
  onPick: (model: string) => void;
};

/**
 * Picks a model from a provider's catalogue. It is a dialog of its own, with a
 * single scrolling list under a filter: the catalogue runs to a hundred-odd
 * entries, and a list nested in the settings screen's own scroll cannot be
 * scrolled on Android at all.
 */
export function ModelPickerDialog({
  open,
  onOpenChange,
  models,
  selected,
  providerLabel,
  onPick,
}: ModelPickerDialogProps) {
  const scrollRef = React.useRef<React.ComponentRef<typeof ScrollView>>(null);
  // The selected row's offset, so opening the dialog lands on the model in use
  // instead of the top of a hundred-entry catalogue.
  const [selectedTop, setSelectedTop] = React.useState<number | null>(null);
  const [filter, setFilter] = React.useState('');
  const query = filter.trim().toLowerCase();
  const filtered = React.useMemo(
    () => (query ? models.filter((id) => id.toLowerCase().includes(query)) : models),
    [models, query]
  );

  // Every opening starts from the whole catalogue.
  React.useEffect(() => {
    if (!open) {
      setFilter('');
      setSelectedTop(null);
    }
  }, [open]);

  React.useEffect(() => {
    if (open && selectedTop != null && !query) {
      scrollRef.current?.scrollTo({ y: Math.max(0, selectedTop - SELECTED_TOP_OFFSET), animated: false });
    }
  }, [open, selectedTop, query]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0">
        <View className="gap-3 p-6 pb-3">
          <DialogHeader>
            <DialogTitle className="pr-6">Pilih model</DialogTitle>
            <DialogDescription>
              {models.length} model di {providerLabel}. Ketuk satu untuk memakainya.
            </DialogDescription>
          </DialogHeader>

          <View className="relative justify-center">
            <View className="absolute left-3 z-10" pointerEvents="none">
              <Icon as={Search} className="text-muted-foreground size-4" />
            </View>
            <Input
              value={filter}
              onChangeText={setFilter}
              placeholder="Saring model..."
              className="pl-9"
              returnKeyType="search"
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>
        </View>

        <ScrollView
          ref={scrollRef}
          style={{ flexShrink: 1 }}
          contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 24 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          {filtered.length === 0 ? (
            <View className="border-border m-3 items-center gap-2 rounded-lg border border-dashed px-4 py-6">
              <Icon as={Search} className="text-muted-foreground size-5" />
              <Text className="text-muted-foreground text-center text-sm">
                Tidak ada model yang cocok dengan saringan ini.
              </Text>
            </View>
          ) : (
            filtered.map((id) => {
              const isSelected = id === selected;

              return (
                <Pressable
                  key={id}
                  onPress={() => onPick(id)}
                  onLayout={
                    isSelected ? (event) => setSelectedTop(event.nativeEvent.layout.y) : undefined
                  }
                  className={cn('active:bg-accent flex-row items-center gap-3 rounded-md px-3 py-2.5', isSelected && 'bg-accent')}
                  accessibilityRole="button"
                  accessibilityLabel={`Pakai ${id}`}
                  accessibilityState={{ selected: isSelected }}>
                  <Text
                    className={cn('flex-1 text-sm leading-5', isSelected && 'text-primary font-medium')}
                    numberOfLines={1}>
                    {id}
                  </Text>
                  {isSelected ? <Icon as={Check} className="text-primary size-4" /> : null}
                </Pressable>
              );
            })
          )}
        </ScrollView>
      </DialogContent>
    </Dialog>
  );
}
