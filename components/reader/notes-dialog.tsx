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
import type { ReaderSelection } from '@/lib/reader/types';
import { cn } from '@/lib/utils';
import { Highlighter, StickyNote, Trash2 } from 'lucide-react-native';
import * as React from 'react';
import { Keyboard, Pressable, ScrollView, View } from 'react-native';

type NotesDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  notes: Note[];
  currentLabel: string | null;
  /** A passage the reader just selected and chose to keep; the note is saved on it. */
  quote?: ReaderSelection | null;
  onAdd: (content: string, quote?: ReaderSelection) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onJump: (note: Note) => void;
};

/** The passage a note was saved on, shown above whatever the reader wrote about it. */
function QuoteBlock({ text, compact = false }: { text: string; compact?: boolean }) {
  return (
    <View
      className={cn(
        'bg-muted border-primary gap-1 rounded-md border-l-2 py-2 pr-2 pl-3',
        compact && 'py-1.5'
      )}>
      <Text className="text-muted-foreground text-[11px] font-medium tracking-wide uppercase">
        Kutipan
      </Text>
      <Text className={cn('leading-5 italic', compact ? 'text-xs' : 'text-sm')} numberOfLines={6}>
        “{text}”
      </Text>
    </View>
  );
}

export function NotesDialog({
  open,
  onOpenChange,
  notes,
  currentLabel,
  quote = null,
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

  // A quote can be saved on its own; a plain note needs something written.
  const canSave =
    !isAdding && Boolean(quote?.cfi || currentLabel) && (Boolean(quote) || draft.trim().length > 0);

  async function handleAdd() {
    if (!canSave) {
      return;
    }

    setIsAdding(true);
    setError(null);

    try {
      await onAdd(draft.trim(), quote ?? undefined);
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
      <DialogContent className="p-0">
        <ScrollView
          style={{ flexShrink: 1 }}
          contentContainerStyle={{ gap: 16, padding: 24 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <DialogHeader>
            <DialogTitle className="pr-6">Catatan</DialogTitle>
            <DialogDescription>
              {quote
                ? 'Simpan kutipan ini sebagai catatan; tandanya tetap terlihat di buku.'
                : (currentLabel ?? 'Buka halaman untuk menandai posisi catatan.')}
            </DialogDescription>
          </DialogHeader>

          {quote ? (
            <View className="gap-2">
              <QuoteBlock text={quote.text} />
              <Text className="text-muted-foreground text-xs">
                Blok teks di buku lalu ketuk “Simpan ke catatan” untuk menyimpan kutipan seperti
                ini.
              </Text>
            </View>
          ) : null}

          <View className="gap-2">
            <Input
              value={draft}
              onChangeText={setDraft}
              placeholder={
                quote
                  ? 'Catatanmu untuk kutipan ini (opsional)...'
                  : 'Tulis catatan untuk posisi ini...'
              }
              multiline
              textAlignVertical="top"
              className="min-h-24 py-3"
            />
            <Button onPress={handleAdd} disabled={!canSave}>
              <Text>{isAdding ? 'Menyimpan...' : quote ? 'Simpan kutipan' : 'Simpan catatan'}</Text>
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
                    className="gap-2 active:opacity-70"
                    accessibilityRole="button"
                    accessibilityLabel={`Buka ${note.positionLabel ?? 'posisi catatan'}`}>
                    <View className="flex-row items-center justify-between gap-2">
                      <View className="flex-row items-center gap-1.5">
                        {note.quote ? (
                          <Icon as={Highlighter} className="text-primary size-3.5" />
                        ) : null}
                        <Text className="text-muted-foreground text-xs font-medium">
                          {note.positionLabel ?? 'Posisi catatan'}
                        </Text>
                      </View>
                      <Text className="text-muted-foreground text-xs">
                        {formatDate(note.createdAt)}
                      </Text>
                    </View>
                    {note.quote ? <QuoteBlock text={note.quote} compact /> : null}
                    {note.content ? (
                      <Text className="text-sm leading-5">{note.content}</Text>
                    ) : null}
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
