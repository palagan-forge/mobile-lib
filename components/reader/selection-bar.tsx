import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { Highlighter, Languages, Sparkles, X } from 'lucide-react-native';
import { ActivityIndicator, View } from 'react-native';

type SelectionBarProps = {
  /** The selected passage, or the one the reader asked to translate. */
  text: string;
  /** Only set while the passage is still selected in the book. */
  onSave?: () => void;
  onDismiss: () => void;
  onTranslate?: () => void;
  isTranslating?: boolean;
  /** Makes an illustration from the passage; absent when it cannot be placed. */
  onIllustrate?: () => void;
  isIllustrating?: boolean;
  translation?: string | null;
  translationError?: string | null;
};

/**
 * Sits over the page for as long as a passage is selected in an EPUB: offers
 * to keep it as a note or to translate it on the spot, or to drop the
 * selection without hunting for the system selection menu. A translation that
 * was asked for stays visible even after the selection itself is gone.
 */
export function SelectionBar({
  text,
  onSave,
  onDismiss,
  onTranslate,
  isTranslating = false,
  onIllustrate,
  isIllustrating = false,
  translation,
  translationError,
}: SelectionBarProps) {
  return (
    <View className="border-border bg-background absolute top-2 right-2 left-2 gap-2 rounded-lg border p-2 shadow-md shadow-black/10">
      <View className="flex-row items-start gap-2">
        <Icon as={Highlighter} className="text-primary mt-0.5 size-4 shrink-0" />
        <Text className="text-muted-foreground flex-1 text-xs italic" numberOfLines={2}>
          “{text}”
        </Text>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 shrink-0"
          onPress={onDismiss}
          accessibilityLabel="Tutup pilihan teks">
          <Icon as={X} className="size-4" />
        </Button>
      </View>

      {/* The actions get a row of their own and wrap: three buttons beside the
          quote overflowed the bar on a phone and the last one hung outside it. */}
      {onTranslate || onIllustrate || onSave ? (
        <View className="flex-row flex-wrap items-center gap-1.5 pl-6">
          {onTranslate ? (
            <Button
              variant="outline"
              size="sm"
              onPress={onTranslate}
              disabled={isTranslating}
              accessibilityLabel="Terjemahkan teks yang dipilih">
              {isTranslating ? <ActivityIndicator /> : <Icon as={Languages} className="size-4" />}
              <Text>{isTranslating ? 'Menerjemahkan' : 'Terjemahkan'}</Text>
            </Button>
          ) : null}
          {onIllustrate ? (
            <Button
              variant="outline"
              size="sm"
              onPress={onIllustrate}
              disabled={isIllustrating}
              accessibilityLabel="Buat ilustrasi dari teks yang dipilih">
              {isIllustrating ? <ActivityIndicator /> : <Icon as={Sparkles} className="size-4" />}
              <Text>{isIllustrating ? 'Menyiapkan' : 'Ilustrasi'}</Text>
            </Button>
          ) : null}
          {onSave ? (
            <Button size="sm" onPress={onSave} accessibilityLabel="Simpan kutipan ke catatan">
              <Text>Simpan</Text>
            </Button>
          ) : null}
        </View>
      ) : null}

      {translation ? (
        <View className="border-border border-t pt-2">
          <Text className="text-sm leading-5">{translation}</Text>
        </View>
      ) : null}
      {translationError ? (
        <View className="border-border flex-row items-start gap-1.5 border-t pt-2">
          <Icon as={Languages} className="text-destructive mt-0.5 size-3.5 shrink-0" />
          <Text className="text-destructive flex-1 text-xs leading-4">{translationError}</Text>
        </View>
      ) : null}
    </View>
  );
}
