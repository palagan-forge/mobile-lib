import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  useDialogMaxHeight,
} from '@/components/ui/dialog';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { deleteIllustration, listIllustrationsForBook } from '@/lib/db/illustrations';
import { forgetIllustrationCache } from '@/lib/image/reader';
import type { Illustration } from '@/lib/library/types';
import { deleteStoredIllustration } from '@/lib/storage/illustrations';
import { ImageIcon, Trash2 } from 'lucide-react-native';
import * as React from 'react';
import { Image, Pressable, ScrollView, View } from 'react-native';

type IllustrationGalleryDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bookId: string;
  bookTitle: string;
  /** Called after a picture is removed, so the page can take it down. */
  onDeleted?: (illustration: Illustration) => void;
};

/** Shows the pictures saved for a book and lets them be removed. */
export function IllustrationGalleryDialog({
  open,
  onOpenChange,
  bookId,
  bookTitle,
  onDeleted,
}: IllustrationGalleryDialogProps) {
  const maxHeight = useDialogMaxHeight();
  const [items, setItems] = React.useState<Illustration[]>([]);
  const [selected, setSelected] = React.useState<Illustration | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) {
      return;
    }

    setSelected(null);
    setError(null);

    void listIllustrationsForBook(bookId)
      .then(setItems)
      .catch((loadError: unknown) =>
        setError(loadError instanceof Error ? loadError.message : String(loadError))
      );
  }, [open, bookId]);

  async function remove(illustration: Illustration) {
    setError(null);

    try {
      await deleteIllustration(illustration.id);
      forgetIllustrationCache(illustration.fileUri);
      deleteStoredIllustration(illustration.fileUri);
      setItems((current) => current.filter((item) => item.id !== illustration.id));
      setSelected(null);
      onDeleted?.(illustration);
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : String(removeError));
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0">
        <ScrollView
          style={{ flexShrink: 1, maxHeight }}
          contentContainerStyle={{ gap: 12, padding: 24 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator>
          <DialogHeader>
            <DialogTitle className="pr-6">Ilustrasi</DialogTitle>
            <DialogDescription>
              {items.length === 0
                ? `Belum ada ilustrasi untuk ${bookTitle}.`
                : `${items.length} ilustrasi tersimpan untuk ${bookTitle}.`}
            </DialogDescription>
          </DialogHeader>

          {error ? <Text className="text-destructive text-xs leading-4">{error}</Text> : null}

          {selected ? (
            <View className="gap-3">
              <Image
                source={{ uri: selected.fileUri }}
                resizeMode="contain"
                accessibilityLabel="Ilustrasi tersimpan"
                style={{ width: '100%', aspectRatio: 3 / 4, borderRadius: 10 }}
              />
              <Text className="text-muted-foreground text-xs leading-4" numberOfLines={3}>
                “{selected.quote}”
              </Text>
              <View className="flex-row gap-2">
                <Button variant="outline" className="flex-1" onPress={() => setSelected(null)}>
                  <Text>Kembali</Text>
                </Button>
                <Button variant="destructive" onPress={() => void remove(selected)}>
                  <Icon as={Trash2} className="size-4" />
                  <Text>Hapus</Text>
                </Button>
              </View>
            </View>
          ) : items.length === 0 ? (
            <View className="border-border items-center gap-2 rounded-lg border border-dashed px-4 py-6">
              <Icon as={ImageIcon} className="text-muted-foreground size-5" />
              <Text className="text-muted-foreground text-center text-sm">
                Pilih paragraf di halaman, lalu tekan Ilustrasi untuk membuat yang pertama.
              </Text>
            </View>
          ) : (
            <View className="flex-row flex-wrap gap-2">
              {items.map((item) => (
                <Pressable
                  key={item.id}
                  onPress={() => setSelected(item)}
                  className="active:opacity-80"
                  accessibilityRole="button"
                  accessibilityLabel={`Buka ilustrasi: ${item.quote}`}
                  style={{ width: '48%' }}>
                  <Image
                    source={{ uri: item.fileUri }}
                    resizeMode="cover"
                    style={{ width: '100%', aspectRatio: 3 / 4, borderRadius: 8 }}
                  />
                  <Text className="text-muted-foreground mt-1 text-xs" numberOfLines={2}>
                    {item.quote}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
        </ScrollView>
      </DialogContent>
    </Dialog>
  );
}
