import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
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
import {
  PRESET_GENRES,
  UNCATEGORIZED_GENRE,
  fileTypeLabel,
  formatFileSize,
} from '@/lib/library/format';
import type { Book } from '@/lib/library/types';
import { cn } from '@/lib/utils';
import {
  ChevronLeft,
  ChevronRight,
  Pencil,
  Tag,
  Trash2,
  type LucideIcon,
} from 'lucide-react-native';
import * as React from 'react';
import { Keyboard, Pressable, ScrollView, View } from 'react-native';

export type BookDialogStep = 'menu' | 'genre' | 'rename' | 'delete';

type BookActionsDialogProps = {
  book: Book | null;
  open: boolean;
  initialStep?: BookDialogStep;
  onOpenChange: (open: boolean) => void;
  onSaveGenre: (id: string, genre: string) => Promise<void>;
  onSaveTitle: (id: string, title: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
};

export function BookActionsDialog({
  book,
  open,
  initialStep = 'menu',
  onOpenChange,
  onSaveGenre,
  onSaveTitle,
  onDelete,
}: BookActionsDialogProps) {
  const [step, setStep] = React.useState<BookDialogStep>(initialStep);
  const [genreDraft, setGenreDraft] = React.useState('');
  const [titleDraft, setTitleDraft] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [isSaving, setIsSaving] = React.useState(false);

  const bookId = book?.id;
  const wasOpenRef = React.useRef(open);

  React.useEffect(() => {
    if (!open || !book) {
      return;
    }

    setStep(initialStep);
    setGenreDraft(book.genre);
    setTitleDraft(book.title);
    setError(null);
    setIsSaving(false);
    // Only reset when the dialog opens for a book, not on every list refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialStep, bookId]);

  // Covers closes that bypass `handleOpenChange`, e.g. the book disappearing
  // after a list refresh, so the next open still starts from the initial step.
  React.useEffect(() => {
    if (wasOpenRef.current && !open) {
      setStep(initialStep);
      setError(null);
      setIsSaving(false);
      Keyboard.dismiss();
    }

    wasOpenRef.current = open;
  }, [open, initialStep]);

  async function runAction(action: () => Promise<void>) {
    if (isSaving) {
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      await action();
      handleOpenChange(false);
    } catch (actionError) {
      setError(getErrorMessage(actionError));
    } finally {
      setIsSaving(false);
    }
  }

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      // Reset while closing so the next open never mounts the rename input
      // (and its autoFocus keyboard) from a stale step.
      setStep(initialStep);
      setGenreDraft('');
      setTitleDraft('');
      setError(null);
      setIsSaving(false);
      Keyboard.dismiss();
    } else if (initialStep !== 'rename') {
      // Do not inherit a keyboard from the screen underneath (e.g. search).
      Keyboard.dismiss();
    }

    onOpenChange(nextOpen);
  }

  function handleSaveGenre() {
    if (!book) {
      return;
    }

    const nextGenre = genreDraft.trim() || UNCATEGORIZED_GENRE;
    void runAction(() => onSaveGenre(book.id, nextGenre));
  }

  function handleSaveTitle() {
    if (!book) {
      return;
    }

    const nextTitle = titleDraft.trim();

    if (nextTitle.length === 0) {
      setError('Judul buku tidak boleh kosong.');
      return;
    }

    void runAction(() => onSaveTitle(book.id, nextTitle));
  }

  function handleDelete() {
    if (!book) {
      return;
    }

    void runAction(() => onDelete(book.id));
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-full p-0">
        <ScrollView
          style={{ flexShrink: 1 }}
          contentContainerStyle={{ gap: 20, padding: 24 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          {!book ? null : step === 'menu' ? (
            <>
              <DialogHeader>
                <DialogTitle className="pr-6" numberOfLines={2}>
                  {book.title}
                </DialogTitle>
                <DialogDescription>
                  {fileTypeLabel(book.fileType, book.fileName)} · {formatFileSize(book.fileSize)} ·{' '}
                  {book.genre}
                </DialogDescription>
              </DialogHeader>

              <View className="gap-1">
                <ActionRow
                  icon={Tag}
                  label="Atur genre"
                  value={book.genre}
                  onPress={() => setStep('genre')}
                />
                <ActionRow
                  icon={Pencil}
                  label="Ubah judul"
                  value={book.title}
                  onPress={() => setStep('rename')}
                />
                <ActionRow
                  icon={Trash2}
                  label="Hapus buku"
                  value="Hapus metadata dan file fisik"
                  destructive
                  onPress={() => setStep('delete')}
                />
              </View>
            </>
          ) : step === 'genre' ? (
            <>
              <StepHeader
                title="Atur genre"
                description={`Genre saat ini: ${book.genre}`}
                onBack={() => setStep('menu')}
              />

              <View className="gap-2">
                <Text className="text-sm font-medium">Genre preset</Text>
                <View className="flex-row flex-wrap gap-2">
                  {PRESET_GENRES.map((preset) => (
                    <Chip
                      key={preset}
                      label={preset}
                      selected={genreDraft === preset}
                      onPress={() => setGenreDraft(preset)}
                    />
                  ))}
                  <Chip
                    label={UNCATEGORIZED_GENRE}
                    selected={genreDraft === UNCATEGORIZED_GENRE}
                    onPress={() => setGenreDraft(UNCATEGORIZED_GENRE)}
                  />
                </View>
              </View>

              <View className="gap-2">
                <Text className="text-sm font-medium">Atau tulis genre sendiri</Text>
                <Input
                  value={genreDraft}
                  onChangeText={setGenreDraft}
                  placeholder="Contoh: Historical Fiction"
                  autoCapitalize="words"
                  returnKeyType="done"
                  onSubmitEditing={handleSaveGenre}
                />
              </View>

              <ErrorText message={error} />

              <Button
                onPress={handleSaveGenre}
                disabled={isSaving || genreDraft.trim().length === 0}>
                <Text>{isSaving ? 'Menyimpan...' : 'Simpan genre'}</Text>
              </Button>
            </>
          ) : step === 'rename' ? (
            <>
              <StepHeader
                title="Ubah judul"
                description="Judul ini hanya tersimpan di aplikasi. Nama file asli tidak diubah."
                onBack={() => setStep('menu')}
              />

              <Input
                value={titleDraft}
                onChangeText={setTitleDraft}
                placeholder="Judul buku"
                autoFocus
                selectTextOnFocus
                returnKeyType="done"
                onSubmitEditing={handleSaveTitle}
              />

              <ErrorText message={error} />

              <Button
                onPress={handleSaveTitle}
                disabled={isSaving || titleDraft.trim().length === 0}>
                <Text>{isSaving ? 'Menyimpan...' : 'Simpan judul'}</Text>
              </Button>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>Hapus buku?</DialogTitle>
                <DialogDescription>
                  &quot;{book.title}&quot; beserta file fisiknya di folder internal aplikasi akan
                  dihapus permanen. Tindakan ini tidak dapat dibatalkan.
                </DialogDescription>
              </DialogHeader>

              <ErrorText message={error} />

              <View className="flex-row justify-end gap-2">
                <Button
                  variant="outline"
                  onPress={() =>
                    initialStep === 'delete' ? handleOpenChange(false) : setStep('menu')
                  }
                  disabled={isSaving}>
                  <Text>Batal</Text>
                </Button>
                <Button variant="destructive" onPress={handleDelete} disabled={isSaving}>
                  <Text>{isSaving ? 'Menghapus...' : 'Hapus'}</Text>
                </Button>
              </View>
            </>
          )}
        </ScrollView>
      </DialogContent>
    </Dialog>
  );
}

type ActionRowProps = {
  icon: LucideIcon;
  label: string;
  value: string;
  destructive?: boolean;
  onPress: () => void;
};

function ActionRow({ icon, label, value, destructive = false, onPress }: ActionRowProps) {
  return (
    <Pressable
      onPress={onPress}
      className="active:bg-accent flex-row items-center gap-3 rounded-md px-2 py-3"
      accessibilityRole="button">
      <Icon
        as={icon}
        className={cn('size-4', destructive ? 'text-destructive' : 'text-muted-foreground')}
      />
      <View className="flex-1 gap-0.5">
        <Text className={cn('text-sm font-medium', destructive && 'text-destructive')}>
          {label}
        </Text>
        <Text className="text-muted-foreground text-xs" numberOfLines={1}>
          {value}
        </Text>
      </View>
      <Icon as={ChevronRight} className="text-muted-foreground size-4" />
    </Pressable>
  );
}

type StepHeaderProps = {
  title: string;
  description?: string;
  onBack: () => void;
};

function StepHeader({ title, description, onBack }: StepHeaderProps) {
  return (
    <DialogHeader>
      <View className="flex-row items-center gap-1">
        <Button variant="ghost" size="icon" className="-ml-3" onPress={onBack}>
          <Icon as={ChevronLeft} className="size-4" />
        </Button>
        <DialogTitle className="flex-1 pr-6">{title}</DialogTitle>
      </View>
      {description ? <DialogDescription>{description}</DialogDescription> : null}
    </DialogHeader>
  );
}

function ErrorText({ message }: { message: string | null }) {
  if (!message) {
    return null;
  }

  return <Text className="text-destructive text-sm">{message}</Text>;
}
