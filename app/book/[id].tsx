import { BookActionsDialog, type BookDialogStep } from '@/components/library/book-actions-dialog';
import { BookThumbnail } from '@/components/library/book-thumbnail';
import { ThemeToggle } from '@/components/theme-toggle';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Icon } from '@/components/ui/icon';
import { Separator } from '@/components/ui/separator';
import { Text } from '@/components/ui/text';
import { getErrorMessage } from '@/lib/library/errors';
import { fileTypeLabel, formatDate, formatFileSize } from '@/lib/library/format';
import { useLibrary } from '@/lib/library/library-provider';
import type { ReadingMode } from '@/lib/library/types';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import {
  ArrowLeft,
  BookOpen,
  BookX,
  ImagePlus,
  RotateCcw,
  Tag,
  Trash2,
} from 'lucide-react-native';
import * as React from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export default function BookDetailScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string }>();
  const {
    books,
    isLoading,
    markOpened,
    changeGenre,
    renameBook,
    removeBook,
    changeReadingMode,
    setCustomThumbnail,
    resetThumbnail,
    requestThumbnail,
  } = useLibrary();

  const book = React.useMemo(
    () => books.find((item) => item.id === params.id) ?? null,
    [books, params.id]
  );

  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [dialogStep, setDialogStep] = React.useState<BookDialogStep>('genre');
  const [modeError, setModeError] = React.useState<string | null>(null);
  const [thumbBusy, setThumbBusy] = React.useState(false);
  const [thumbError, setThumbError] = React.useState<string | null>(null);

  const bookId = book?.id;

  React.useEffect(() => {
    if (!bookId) {
      return;
    }

    setModeError(null);
    setThumbError(null);
    void markOpened(bookId);
  }, [bookId, markOpened]);

  function openDialog(step: BookDialogStep) {
    setDialogStep(step);
    setDialogOpen(true);
  }

  async function handleReadingMode(mode: ReadingMode) {
    if (!book || book.readingMode === mode) {
      return;
    }

    setModeError(null);

    try {
      await changeReadingMode(book.id, mode);
    } catch (error) {
      setModeError(getErrorMessage(error));
    }
  }

  async function handlePickThumbnail() {
    if (!book || thumbBusy) {
      return;
    }

    setThumbError(null);
    setThumbBusy(true);

    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (!permission.granted) {
        throw new Error('Izin akses galeri diperlukan untuk memilih thumbnail.');
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [3, 4],
        quality: 0.85,
      });

      if (result.canceled) {
        return;
      }

      const asset = result.assets[0];

      if (!asset) {
        return;
      }

      await setCustomThumbnail(book.id, { uri: asset.uri });
    } catch (error) {
      setThumbError(getErrorMessage(error));
    } finally {
      setThumbBusy(false);
    }
  }

  async function applyResetThumbnail(id: string) {
    setThumbBusy(true);
    setThumbError(null);

    try {
      await resetThumbnail(id);
    } catch (error) {
      setThumbError(getErrorMessage(error));
    } finally {
      setThumbBusy(false);
    }
  }

  function handleResetThumbnail() {
    if (!book || thumbBusy) {
      return;
    }

    const id = book.id;

    Alert.alert(
      'Pakai thumbnail halaman pertama?',
      'Thumbnail pilihanmu akan dihapus dan diganti dengan halaman pertama buku.',
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Ganti',
          style: 'destructive',
          onPress: () => {
            void applyResetThumbnail(id);
          },
        },
      ]
    );
  }

  function goBack() {
    if (router.canGoBack()) {
      router.back();
      return;
    }

    router.replace('/');
  }

  const readLabel = book?.lastPosition
    ? (book.progressPercent ?? 0) >= 1
      ? `${Math.round(book.progressPercent)}% dibaca`
      : 'Lanjut membaca'
    : 'Belum dibaca';
  const canRead = book?.fileType === 'pdf' || book?.fileType === 'epub';
  const totalPagesLabel =
    book && book.totalPages
      ? book.fileType === 'epub'
        ? `≈ ${book.totalPages} halaman (estimasi)`
        : `${book.totalPages} halaman`
      : 'Belum diketahui';

  return (
    <View className="bg-background flex-1">
      <View
        className="border-border bg-background flex-row items-center gap-1 border-b px-2 pb-2"
        style={{ paddingTop: insets.top + 4 }}>
        <Button variant="ghost" size="icon" accessibilityLabel="Kembali" onPress={goBack}>
          <Icon as={ArrowLeft} className="size-5" />
        </Button>
        <Text className="flex-1 text-base font-semibold" numberOfLines={1}>
          Detail Buku
        </Text>
        <ThemeToggle />
      </View>

      {isLoading ? (
        <View className="flex-1 items-center justify-center gap-3">
          <ActivityIndicator color="#8b8b8b" />
          <Text className="text-muted-foreground text-sm">Memuat buku...</Text>
        </View>
      ) : !book ? (
        <View className="flex-1 items-center justify-center gap-4 px-8">
          <View className="border-border bg-muted h-16 w-16 items-center justify-center rounded-full border">
            <Icon as={BookX} className="text-muted-foreground size-7" />
          </View>
          <View className="items-center gap-1.5">
            <Text className="text-lg font-semibold">Buku tidak ditemukan</Text>
            <Text className="text-muted-foreground text-center text-sm leading-5">
              Buku ini mungkin sudah dihapus dari perpustakaan.
            </Text>
          </View>
          <Button onPress={() => router.replace('/')}>
            <Text>Kembali ke library</Text>
          </Button>
        </View>
      ) : (
        <>
          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}>
            <View className="gap-6 px-4 pt-6">
              <View className="items-center gap-4">
                <BookThumbnail
                  uri={book.thumbnailUri}
                  label={fileTypeLabel(book.fileType, book.fileName)}
                  className="h-40 w-28 rounded-xl shadow-sm shadow-black/5"
                  iconClassName="text-muted-foreground size-10"
                  labelClassName="text-muted-foreground mt-2 text-xs font-semibold tracking-widest"
                />

                <View className="flex-row items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={thumbBusy}
                    onPress={() => void handlePickThumbnail()}>
                    {thumbBusy ? (
                      <ActivityIndicator size="small" />
                    ) : (
                      <Icon as={ImagePlus} className="size-4" />
                    )}
                    <Text>{book.thumbnailUri ? 'Ganti thumbnail' : 'Pilih thumbnail'}</Text>
                  </Button>

                  {book.thumbnailSource === 'custom' ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={thumbBusy}
                      onPress={handleResetThumbnail}>
                      <Icon as={RotateCcw} className="size-4" />
                      <Text>Pakai halaman 1</Text>
                    </Button>
                  ) : !book.thumbnailUri && canRead ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={thumbBusy}
                      onPress={() => requestThumbnail(book.id)}>
                      <Icon as={RotateCcw} className="size-4" />
                      <Text>Ambil halaman 1</Text>
                    </Button>
                  ) : null}
                </View>

                {thumbError ? (
                  <Text className="text-destructive text-center text-xs leading-4">{thumbError}</Text>
                ) : (
                  <Text className="text-muted-foreground text-center text-xs leading-4">
                    {book.thumbnailSource === 'custom'
                      ? 'Thumbnail dari galeri.'
                      : book.thumbnailUri
                        ? 'Thumbnail otomatis dari halaman pertama.'
                        : canRead
                          ? 'Thumbnail halaman pertama belum tersedia.'
                          : 'Thumbnail belum tersedia untuk file ini.'}
                  </Text>
                )}

                <View className="items-center gap-2">
                  <Text className="text-center text-xl leading-7 font-semibold" numberOfLines={3}>
                    {book.title}
                  </Text>
                  <View className="flex-row flex-wrap items-center justify-center gap-2">
                    <Badge variant="secondary">
                      <Text className="text-xs">{book.genre}</Text>
                    </Badge>
                    <Badge variant="outline">
                      <Text className="text-xs">{fileTypeLabel(book.fileType, book.fileName)}</Text>
                    </Badge>
                    <Badge variant="outline">
                      <Text className="text-xs">{readLabel}</Text>
                    </Badge>
                  </View>
                </View>
              </View>

              <View className="gap-2">
                <Button
                  className="w-full"
                  disabled={!canRead}
                  onPress={() =>
                    book && router.push({ pathname: '/reader/[id]', params: { id: book.id } })
                  }>
                  <Icon as={BookOpen} className="size-4" />
                  <Text>{book.lastPosition ? 'Lanjutkan membaca' : 'Mulai membaca'}</Text>
                </Button>
                {!canRead ? (
                  <Text className="text-muted-foreground text-center text-xs">
                    Pembaca hanya mendukung file PDF dan EPUB.
                  </Text>
                ) : null}
              </View>

              {canRead ? (
                <View className="border-border bg-card gap-3 rounded-xl border p-4">
                  <View className="gap-0.5">
                    <Text className="text-sm font-semibold">Mode baca</Text>
                    <Text className="text-muted-foreground text-xs leading-4">
                      {book.readingMode === 'scroll'
                        ? 'Gulir halaman terus-menerus. Tombol dan ketukan pindah halaman dinonaktifkan.'
                        : 'Pindah halaman dengan ketukan di sisi layar atau tombol Sebelumnya/Berikutnya.'}
                    </Text>
                  </View>

                  <View className="flex-row gap-2">
                    <Chip
                      label="Halaman"
                      selected={book.readingMode === 'paged'}
                      onPress={() => void handleReadingMode('paged')}
                    />
                    <Chip
                      label="Scroll"
                      selected={book.readingMode === 'scroll'}
                      onPress={() => void handleReadingMode('scroll')}
                    />
                  </View>

                  {modeError ? <Text className="text-destructive text-xs">{modeError}</Text> : null}
                </View>
              ) : null}

              <View className="border-border bg-card rounded-xl border p-4">
                <InfoRow label="Genre">
                  <View className="flex-1 flex-row items-center justify-between gap-2">
                    <Text className="text-sm font-medium">{book.genre}</Text>
                    <Pressable
                      className="border-border active:bg-accent flex-row items-center gap-1 rounded-full border px-2 py-1"
                      onPress={() => openDialog('genre')}
                      accessibilityRole="button"
                      accessibilityLabel="Ubah genre">
                      <Icon as={Tag} className="text-muted-foreground size-3" />
                      <Text className="text-muted-foreground text-xs">Ubah</Text>
                    </Pressable>
                  </View>
                </InfoRow>

                <Separator className="my-3" />

                <InfoRow label="Tipe file">
                  <Text className="text-sm">{fileTypeLabel(book.fileType, book.fileName)}</Text>
                </InfoRow>

                <Separator className="my-3" />

                <InfoRow label="Ukuran">
                  <Text className="text-sm">{formatFileSize(book.fileSize)}</Text>
                </InfoRow>

                <Separator className="my-3" />

                <InfoRow label="Status">
                  <Text className="text-sm">{readLabel}</Text>
                </InfoRow>

                <Separator className="my-3" />

                <InfoRow label="Halaman">
                  <Text className="text-sm">{totalPagesLabel}</Text>
                </InfoRow>

                <Separator className="my-3" />

                <InfoRow label="Progres">
                  <Text className="text-sm">
                    {book.lastPosition ? `${Math.round(book.progressPercent)}%` : '0%'}
                  </Text>
                </InfoRow>

                <Separator className="my-3" />

                <InfoRow label="Ditambahkan">
                  <Text className="text-sm">{formatDate(book.createdAt)}</Text>
                </InfoRow>

                <Separator className="my-3" />

                <InfoRow label="Terakhir dibuka">
                  <Text className="text-sm">{formatDate(book.lastOpenedAt)}</Text>
                </InfoRow>
              </View>

              <View className="border-border bg-card gap-2 rounded-xl border p-4">
                <Text className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                  Penyimpanan internal
                </Text>
                <Text className="text-muted-foreground text-xs">Nama file</Text>
                <Text className="text-sm" numberOfLines={2}>
                  {book.fileName}
                </Text>
                <Text className="text-muted-foreground mt-1 text-xs">Lokasi file</Text>
                <Text selectable className="font-mono text-xs leading-5">
                  {book.fileUri}
                </Text>
              </View>

              <View className="border-border bg-card gap-1.5 rounded-xl border p-4">
                <Text className="text-sm font-semibold">Membaca & catatan</Text>
                <Text className="text-muted-foreground text-sm leading-5">
                  Posisi bacaan tersimpan otomatis. Di dalam pembaca kamu bisa menambahkan catatan
                  pada halaman atau posisi tertentu, lalu mengetuknya untuk kembali ke sana.
                </Text>
              </View>

              <Button variant="ghost" className="self-start" onPress={() => openDialog('delete')}>
                <Icon as={Trash2} className="text-destructive size-4" />
                <Text className="text-destructive">Hapus buku</Text>
              </Button>
            </View>
          </ScrollView>

          <BookActionsDialog
            book={book}
            open={dialogOpen}
            initialStep={dialogStep}
            onOpenChange={setDialogOpen}
            onSaveGenre={changeGenre}
            onSaveTitle={renameBook}
            onDelete={async (id) => {
              await removeBook(id);
              goBack();
            }}
          />
        </>
      )}
    </View>
  );
}

function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View className="flex-row items-center gap-3">
      <Text className="text-muted-foreground w-28 text-xs">{label}</Text>
      {children}
    </View>
  );
}
