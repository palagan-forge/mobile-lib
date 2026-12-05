import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  useDialogMaxHeight,
} from '@/components/ui/dialog';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Text } from '@/components/ui/text';
import { TARGET_LANGUAGES } from '@/lib/ai/languages';
import type { Translation, TranslationMode } from '@/lib/library/types';
import type { BookFormat, ReaderBlock, ReaderLocation } from '@/lib/reader/types';
import { plainText } from '@/lib/translate/markup';
import { PDF_RANGE_MAX, type BookTranslation } from '@/lib/translate/use-book-translation';
import { useRouter } from 'expo-router';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Languages,
  RefreshCw,
  Settings,
  Square,
} from 'lucide-react-native';
import * as React from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';

const MODE_OPTIONS: { value: TranslationMode; label: string }[] = [
  { value: 'original', label: 'Asli' },
  { value: 'translated', label: 'Terjemahan' },
  { value: 'bilingual', label: 'Berdampingan' },
];

const PAGE_SPANS = [1, 2, 3, 5];

/** 12400 → "12.400", without depending on Intl being available. */
function groupThousands(value: number): string {
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

type PdfRow = { block: ReaderBlock; row: Translation };

type TranslateDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  format: BookFormat | null;
  location: ReaderLocation | null;
  translation: BookTranslation;
  onTranslate: (options?: { force?: boolean }) => void;
  /** Prepares every block of the book and starts the whole-book job. */
  onTranslateBook: () => void;
  /** Retries only the blocks the last job could not translate. */
  onRetryFailed: () => void;
  onCancel: () => void;
  onModeChange: (mode: TranslationMode) => void;
  onTargetLangChange: (code: string) => Promise<void>;
  onPageSpanChange: (span: number) => void;
};

/**
 * The translation panel of the reader: language and reading mode, how much of
 * what is on screen is translated already, the job under way, and — for a PDF,
 * whose pages are pictures — the translations themselves.
 */
export function TranslateDialog({
  open,
  onOpenChange,
  format,
  location,
  translation,
  onTranslate,
  onTranslateBook,
  onRetryFailed,
  onCancel,
  onModeChange,
  onTargetLangChange,
  onPageSpanChange,
}: TranslateDialogProps) {
  const router = useRouter();
  const maxHeight = useDialogMaxHeight();
  const { progress, blocks, rowsByHref, notice, isTranslating, translatedCount, preparing } =
    translation;
  const { estimate, activeModel, cachedModel, failedBlocks } = translation;
  const { translationPrompt } = translation;
  const isPdf = format === 'pdf';
  const total = blocks.length;
  const isComplete = total > 0 && translatedCount >= total;
  const page = location?.page ?? null;
  const from = page ?? 1;
  const to = Math.min(
    location?.totalPages && location.totalPages > 0
      ? location.totalPages
      : from + translation.pageSpan - 1,
    from + Math.min(translation.pageSpan, PDF_RANGE_MAX) - 1
  );

  function describeTarget() {
    return isPdf
      ? `Terjemahkan halaman ${from === to ? from : `${from}–${to}`}`
      : 'Terjemahkan bagian ini';
  }

  const actionLabel = isTranslating
    ? null
    : translatedCount > 0 && !isComplete
      ? 'Lanjutkan terjemahan'
      : describeTarget();

  const percent =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.done / progress.total) * 100))
      : 0;

  const pdfRows = React.useMemo<PdfRow[]>(() => {
    const listed: PdfRow[] = [];

    for (const block of blocks) {
      const row = rowsByHref[block.href]?.find(
        (item) => item.blockIndex === block.index && item.sourceHash === block.hash
      );

      if (row) {
        listed.push({ block, row });
      }
    }

    return listed;
  }, [blocks, rowsByHref]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0">
        <View className="gap-4 p-6 pb-4">
          <DialogHeader>
            <DialogTitle className="pr-6">Terjemahan</DialogTitle>
            <DialogDescription>
              {isPdf
                ? 'Halaman PDF adalah gambar, jadi terjemahannya dibaca di sini.'
                : 'Diterjemahkan per paragraf dan disimpan; teks asli tidak pernah diubah.'}
            </DialogDescription>
          </DialogHeader>

          {notice ? (
            <View className="border-destructive/30 bg-destructive/10 gap-2 rounded-lg border p-3">
              <View className="flex-row items-start gap-2">
                <Icon as={AlertCircle} className="text-destructive mt-0.5 size-4 shrink-0" />
                <Text className="text-destructive flex-1 text-xs leading-4">{notice}</Text>
              </View>
              <Pressable
                onPress={() => router.push('/settings/ai-provider')}
                className="flex-row items-center gap-1 self-start active:opacity-70"
                accessibilityRole="button"
                accessibilityLabel="Buka pengaturan AI provider">
                <Icon as={Settings} className="text-primary size-3.5" />
                <Text className="text-primary text-xs font-medium">Buka pengaturan AI</Text>
              </Pressable>
            </View>
          ) : null}

          <View className="gap-1.5">
            <Text className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
              Bahasa tujuan
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 6, paddingRight: 16 }}>
              {TARGET_LANGUAGES.map((language) => (
                <Chip
                  key={language.code}
                  label={language.label}
                  selected={language.code === translation.targetLang}
                  onPress={() => void onTargetLangChange(language.code)}
                />
              ))}
            </ScrollView>
          </View>

          <View className="gap-1.5">
            <Label htmlFor="translation-prompt">Arahan terjemahan (opsional)</Label>
            <Input
              id="translation-prompt"
              value={translationPrompt}
              onChangeText={translation.setTranslationPrompt}
              placeholder="mis. pakai bahasa sehari-hari, jangan terjemahkan istilah teknis"
              multiline
              numberOfLines={3}
              textAlignVertical="top"
              maxLength={600}
              className="h-20 py-2"
            />
            <Text className="text-muted-foreground text-xs leading-4">
              Disimpan untuk buku ini dan dipakai pada terjemahan berikutnya.
            </Text>
          </View>

          {isPdf ? (
            (location?.totalPages ?? 0) > 1 ? (
              <View className="gap-1.5">
                <Text className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                  Jangkauan
                </Text>
                <View className="flex-row flex-wrap gap-2">
                  {PAGE_SPANS.map((span) => (
                    <Chip
                      key={span}
                      label={`${span} halaman`}
                      selected={translation.pageSpan === span}
                      onPress={() => onPageSpanChange(span)}
                    />
                  ))}
                </View>
                <Text className="text-muted-foreground text-xs leading-4">
                  Mulai dari halaman {page ?? 'sekarang'}, maksimal {PDF_RANGE_MAX} halaman per
                  permintaan.
                </Text>
              </View>
            ) : null
          ) : (
            <View className="gap-1.5">
              <Text className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                Cara membaca
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {MODE_OPTIONS.map((option) => (
                  <Chip
                    key={option.value}
                    label={option.label}
                    selected={translation.mode === option.value}
                    onPress={() => onModeChange(option.value)}
                  />
                ))}
              </View>
              <Text className="text-muted-foreground text-xs leading-4">
                {translation.mode === 'bilingual'
                  ? 'Terjemahan tampil di bawah paragraf aslinya.'
                  : translation.mode === 'translated'
                    ? 'Terjemahan menggantikan teks asli di halaman.'
                    : 'Teks asli; terjemahan tetap tersimpan.'}
              </Text>
            </View>
          )}

          {total > 0 ? (
            <View className="flex-row items-center gap-2">
              <Icon
                as={isComplete ? CheckCircle2 : Languages}
                className={`size-4 ${isComplete ? 'text-primary' : 'text-muted-foreground'}`}
              />
              <Text className="text-sm">
                {isComplete
                  ? isPdf
                    ? `${total} paragraf diterjemahkan.`
                    : 'Bagian ini sudah lengkap diterjemahkan.'
                  : `${translatedCount} dari ${total} paragraf diterjemahkan.`}
              </Text>
            </View>
          ) : null}

          {estimate && estimate.missing > 0 && !isTranslating ? (
            <Text className="text-muted-foreground text-xs leading-4">
              Sisa {estimate.missing} paragraf · ±{groupThousands(estimate.chars)} karakter · ±
              {estimate.requests} permintaan
            </Text>
          ) : null}

          {cachedModel ? (
            <Text className="text-muted-foreground text-xs leading-4">
              Diterjemahkan dengan {cachedModel}
              {activeModel && activeModel !== cachedModel ? ` · model aktif ${activeModel}` : ''}
            </Text>
          ) : null}

          {progress && !isTranslating ? (
            <View
              className={`gap-1 rounded-lg border p-3 ${
                progress.status === 'error'
                  ? 'border-destructive/30 bg-destructive/10'
                  : 'border-border bg-muted'
              }`}>
              <Text
                className={`text-xs font-medium ${progress.status === 'error' ? 'text-destructive' : ''}`}>
                {progress.status === 'done'
                  ? `Selesai · ${progress.done} diterjemahkan${progress.failed > 0 ? `, ${progress.failed} gagal` : ''}.`
                  : progress.status === 'cancelled'
                    ? `Dibatalkan · ${progress.done} tersimpan.`
                    : progress.message}
              </Text>
              {progress.status === 'error' ? (
                <Text className="text-muted-foreground text-xs leading-4">
                  Paragraf yang sudah selesai tetap tersimpan; melanjutkan hanya mengulang yang
                  belum.
                </Text>
              ) : null}
            </View>
          ) : null}

          {failedBlocks.length > 0 && !isTranslating ? (
            <View className="border-destructive/30 bg-destructive/10 gap-2 rounded-lg border p-3">
              <Text className="text-destructive text-xs font-medium">
                {failedBlocks.length} paragraf gagal diterjemahkan.
              </Text>
              <Text className="text-muted-foreground text-xs leading-4" numberOfLines={2}>
                {plainText(failedBlocks[0]?.text ?? '')}
              </Text>
              <Button variant="outline" size="sm" onPress={onRetryFailed} className="self-start">
                <Icon as={RefreshCw} className="size-3.5" />
                <Text>Coba lagi yang gagal</Text>
              </Button>
            </View>
          ) : null}

          {preparing ? (
            <View className="flex-row items-center gap-2">
              <ActivityIndicator />
              <Text className="text-muted-foreground flex-1 text-sm" numberOfLines={1}>
                {preparing.total > 0
                  ? `Menyiapkan buku · ${preparing.done} dari ${preparing.total} bagian`
                  : 'Menyiapkan buku...'}
              </Text>
              <Button variant="outline" size="sm" onPress={onCancel}>
                <Icon as={Square} className="size-3.5" />
                <Text>Batal</Text>
              </Button>
            </View>
          ) : isTranslating ? (
            <View className="gap-2">
              <View className="flex-row items-center gap-2">
                <ActivityIndicator />
                <Text className="text-muted-foreground flex-1 text-sm" numberOfLines={1}>
                  {progress
                    ? `Menerjemahkan ${progress.done} dari ${progress.total} paragraf${
                        progress.batchCount > 1
                          ? ` · bagian ${progress.batchIndex}/${progress.batchCount}`
                          : ''
                      }`
                    : 'Menerjemahkan...'}
                </Text>
                <Button variant="outline" size="sm" onPress={onCancel}>
                  <Icon as={Square} className="size-3.5" />
                  <Text>Batal</Text>
                </Button>
              </View>
              {progress ? (
                <View className="bg-muted h-1.5 overflow-hidden rounded-full">
                  <View
                    className="bg-primary h-full rounded-full"
                    style={{ width: `${percent}%` }}
                  />
                </View>
              ) : null}
            </View>
          ) : (
            <View className="gap-2">
              <View className="flex-row items-center gap-2">
                <Button className="flex-1" onPress={() => onTranslate()}>
                  <Icon as={Languages} className="size-4" />
                  <Text>{actionLabel}</Text>
                </Button>
                {isComplete ? (
                  <Button
                    variant="outline"
                    onPress={() => onTranslate({ force: true })}
                    accessibilityLabel="Terjemahkan ulang bagian ini">
                    <Icon as={RefreshCw} className="size-4" />
                    <Text>Ulangi</Text>
                  </Button>
                ) : null}
              </View>

              <Button variant="outline" onPress={onTranslateBook}>
                <Icon as={BookOpen} className="size-4" />
                <Text>{isPdf ? 'Terjemahkan seluruh dokumen' : 'Terjemahkan seluruh buku'}</Text>
              </Button>
              <Text className="text-muted-foreground text-xs leading-4">
                Disiapkan dulu, lalu berjalan sampai selesai. Boleh ditinggal — blok yang sudah jadi
                tetap tersimpan dan sisanya dilanjutkan nanti.
              </Text>
            </View>
          )}
        </View>

        {isPdf ? (
          <ScrollView
            style={{ flexShrink: 1, maxHeight }}
            contentContainerStyle={{ gap: 10, paddingHorizontal: 24, paddingBottom: 24 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}>
            {pdfRows.length === 0 ? (
              <View className="border-border items-center gap-2 rounded-lg border border-dashed px-4 py-6">
                <Icon as={Languages} className="text-muted-foreground size-5" />
                <Text className="text-muted-foreground text-center text-sm">
                  Belum ada terjemahan untuk halaman ini.
                </Text>
              </View>
            ) : (
              <>
                <Text className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                  Halaman {from === to ? from : `${from}–${to}`} · {pdfRows.length} paragraf
                </Text>
                {pdfRows.map(({ block, row }) => (
                  <View
                    key={`${block.href}#${block.index}`}
                    className="border-border bg-card gap-1 rounded-lg border p-3">
                    <Text className="text-muted-foreground text-xs leading-4" numberOfLines={2}>
                      {plainText(block.text)}
                    </Text>
                    <Text className="text-sm leading-5">{plainText(row.translatedText)}</Text>
                  </View>
                ))}
              </>
            )}
          </ScrollView>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
