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
import { getErrorMessage } from '@/lib/library/errors';
import { formatDate } from '@/lib/library/format';
import type { Note } from '@/lib/library/types';
import { cn } from '@/lib/utils';
import { StickyNote, Trash2 } from 'lucide-react-native';
import * as React from 'react';
import { Keyboard, Pressable, ScrollView, View } from 'react-native';

type NotesDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  notes: Note[];
  currentLabel: string | null;
  onAdd: (content: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onJump: (note: Note) => void;
};

export function NotesDialog({
  open,
  onOpenChange,
  notes,
  currentLabel,
  onAdd,
  onDelete,
  onJump,
}: NotesDialogProps) {
  const [draft, setDraft] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [busyNoteId, setBusyNoteId] = React.useState<string | null>(null);
  const [isAdding, setIsAdding] = React.useState(false);

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      setDraft('');
      setError(null);
      setIsAdding(false);
      setBusyNoteId(null);
      Keyboard.dismiss();
    }

    onOpenChange(nextOpen);
  }

  async function handleAdd() {
    const content = draft.trim();

    if (content.length === 0 || isAdding) {
      return;
    }

    setIsAdding(true);
    setError(null);

    try {
      await onAdd(content);
      setDraft('');
      Keyboard.dismiss();
    } catch (addError) {
      setError(getErrorMessage(addError));
    } finally {
      setIsAdding(false);
    }
  }

  async function handleDelete(id: string) {
    if (busyNoteId) {
      return;
    }

    setBusyNoteId(id);
    setError(null);

    try {
      await onDelete(id);
    } catch (deleteError) {
      setError(getErrorMessage(deleteError));
    } finally {
      setBusyNoteId(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-full p-0">
        <ScrollView
          style={{ flexShrink: 1 }}
          contentContainerStyle={{ gap: 16, padding: 24 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <DialogHeader>
            <DialogTitle className="pr-6">Catatan</DialogTitle>
            <DialogDescription>
              {currentLabel ?? 'Buka halaman untuk menandai posisi catatan.'}
            </DialogDescription>
          </DialogHeader>

          <View className="gap-2">
            <Input
              value={draft}
              onChangeText={setDraft}
              placeholder="Tulis catatan untuk posisi ini..."
              multiline
              textAlignVertical="top"
              className="min-h-24 py-3"
            />
            <Button
              onPress={handleAdd}
              disabled={isAdding || !currentLabel || draft.trim().length === 0}>
              <Text>{isAdding ? 'Menyimpan...' : 'Simpan catatan'}</Text>
            </Button>
          </View>

          {error ? <Text className="text-destructive text-sm">{error}</Text> : null}

          <View className="gap-2">
            <Text className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
              {notes.length > 0 ? `${notes.length} catatan` : 'Belum ada catatan'}
            </Text>

            {notes.length === 0 ? (
              <View className="border-border items-center gap-2 rounded-lg border border-dashed px-4 py-6">
                <Icon as={StickyNote} className="text-muted-foreground size-5" />
                <Text className="text-muted-foreground text-center text-sm">
                  Catatan yang kamu simpan akan muncul di sini dan bisa diketuk untuk kembali ke
                  posisinya.
                </Text>
              </View>
            ) : (
              notes.map((note) => (
                <View
                  key={note.id}
                  className={cn(
                    'border-border bg-card gap-2 rounded-lg border p-3',
                    busyNoteId === note.id && 'opacity-50'
                  )}>
                  <Pressable
                    onPress={() => onJump(note)}
                    className="gap-1.5 active:opacity-70"
                    accessibilityRole="button"
                    accessibilityLabel={`Buka ${note.positionLabel ?? 'posisi catatan'}`}>
                    <View className="flex-row items-center justify-between gap-2">
                      <Text className="text-muted-foreground text-xs font-medium">
                        {note.positionLabel ?? 'Posisi catatan'}
                      </Text>
                      <Text className="text-muted-foreground text-xs">
                        {formatDate(note.createdAt)}
                      </Text>
                    </View>
                    <Text className="text-sm leading-5">{note.content}</Text>
                  </Pressable>

                  <Button
                    variant="ghost"
                    size="sm"
                    className="self-start px-2"
                    disabled={busyNoteId !== null}
                    accessibilityLabel="Hapus catatan"
                    onPress={() => handleDelete(note.id)}>
                    <Icon as={Trash2} className="text-destructive size-3.5" />
                    <Text className="text-destructive text-xs">Hapus</Text>
                  </Button>
                </View>
              ))
            )}
          </View>
        </ScrollView>
      </DialogContent>
    </Dialog>
  );
}
