import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { Highlighter, X } from 'lucide-react-native';
import { View } from 'react-native';

type SelectionBarProps = {
  text: string;
  onSave: () => void;
  onDismiss: () => void;
};

/**
 * Sits over the page for as long as a passage is selected in an EPUB: offers
 * to keep it as a note, or to drop the selection without hunting for the
 * system selection menu.
 */
export function SelectionBar({ text, onSave, onDismiss }: SelectionBarProps) {
  return (
    <View className="border-border bg-background absolute top-2 right-2 left-2 flex-row items-center gap-2 rounded-lg border p-1.5 pl-3 shadow-md shadow-black/10">
      <Icon as={Highlighter} className="text-primary size-4 shrink-0" />
      <Text className="text-muted-foreground flex-1 text-xs italic" numberOfLines={2}>
        “{text}”
      </Text>
      <Button size="sm" onPress={onSave} accessibilityLabel="Simpan kutipan ke catatan">
        <Text>Simpan ke catatan</Text>
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8"
        onPress={onDismiss}
        accessibilityLabel="Tutup pilihan teks">
        <Icon as={X} className="size-4" />
      </Button>
    </View>
  );
}
