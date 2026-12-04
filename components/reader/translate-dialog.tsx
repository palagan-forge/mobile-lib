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
import { Text } from '@/components/ui/text';
import { TARGET_LANGUAGES } from '@/lib/ai/languages';
import type { Translation, TranslationMode } from '@/lib/library/types';
import type { BookFormat, ReaderBlock, ReaderLocation } from '@/lib/reader/types';
import { plainText } from '@/lib/translate/markup';
import { PDF_RANGE_MAX, type BookTranslation } from '@/lib/translate/use-book-translation';
import { useRouter } from 'expo-router';
import { AlertCircle, CheckCircle2, Languages, RefreshCw, Settings, Square } from 'lucide-react-native';
import * as React from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';

const MODE_OPTIONS: { value: TranslationMode; label: string }[] = [
  { value: 'original', label: 'Asli' },
  { value: 'translated', label: 'Terjemahan' },
  { value: 'bilingual', label: 'Berdampingan' },
];

const PAGE_SPANS = [1, 2, 3, 5];

type PdfRow = { block: ReaderBlock; row: Translation };

type TranslateDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  format: BookFormat | null;
  location: ReaderLocation | null;
  translation: BookTranslation;
  onTranslate: (options?: { force?: boolean }) => void;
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
  onCancel,
  onModeChange,
  onTargetLangChange,
  onPageSpanChange,
}: TranslateDialogProps) {
  const router = useRouter();
  const { progress, blocks, rowsByHref, notice, isTranslating, translatedCount } = translation;
  const isPdf = format === 'pdf';
  const total = blocks.length;
  const isComplete = total > 0 && translatedCount >= total;
  const page = location?.page ?? null;
  const from = page ?? 1;
  const to = Math.min(location?.totalPages && location.totalPages > 0 ? location.totalPages : from + translation.pageSpan - 1, from + Math.min(translation.pageSpan, PDF_RANGE_MAX) - 1);

  function describeTarget() {
    return isPdf ? `Terjemahkan halaman ${from === to ? from : `${from}–${to}`}` : 'Terjemahkan bagian ini';
  }

  const actionLabel = isTranslating
    ? null
    : translatedCount > 0 && !isComplete
      ? 'Lanjutkan terjemahan'
      : describeTarget();

  const percent = progress && progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;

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
                className="active:opacity-70 flex-row items-center gap-1 self-start"
                accessibilityRole="button"
                accessibilityLabel="Buka pengaturan AI provider">
                <Icon as={Settings} className="text-primary size-3.5" />
                <Text className="text-primary text-xs font-medium">Buka pengaturan AI</Text>
              </Pressable>
            </View>
          ) : null}

          <View className="gap-1.5">
            <Text className="text-muted-foreground text-xs font-medium tracking-wide uppercase">Bahasa tujuan</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingRight: 16 }}>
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

          {isPdf ? (
            (location?.totalPages ?? 0) > 1 ? (
              <View className="gap-1.5">
                <Text className="text-muted-foreground text-xs font-medium tracking-wide uppercase">Jangkauan</Text>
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
                  Mulai dari halaman {page ?? 'sekarang'}, maksimal {PDF_RANGE_MAX} halaman per permintaan.
                </Text>
              </View>
            ) : null
          ) : (
            <View className="gap-1.5">
              <Text className="text-muted-foreground text-xs font-medium tracking-wide uppercase">Cara membaca</Text>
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
              <Icon as={isComplete ? CheckCircle2 : Languages} className={`size-4 ${isComplete ? 'text-primary' : 'text-muted-foreground'}`} />
              <Text className="text-sm">
                {isComplete
                  ? isPdf
                    ? `${total} paragraf diterjemahkan.`
                    : 'Bagian ini sudah lengkap diterjemahkan.'
                  : `${translatedCount} dari ${total} paragraf diterjemahkan.`}
              </Text>
            </View>
          ) : null}

          {progress && !isTranslating ? (
            <View
              className={`gap-1 rounded-lg border p-3 ${
                progress.status === 'error'
                  ? 'border-destructive/30 bg-destructive/10'
                  : 'border-border bg-muted'
              }`}>
              <Text className={`text-xs font-medium ${progress.status === 'error' ? 'text-destructive' : ''}`}>
                {progress.status === 'done'
                  ? `Selesai · ${progress.done} diterjemahkan${progress.failed > 0 ? `, ${progress.failed} gagal` : ''}.`
                  : progress.status === 'cancelled'
                    ? `Dibatalkan · ${progress.done} tersimpan.`
                    : progress.message}
              </Text>
              {progress.status === 'error' ? (
                <Text className="text-muted-foreground text-xs leading-4">
                  Paragraf yang sudah selesai tetap tersimpan; melanjutkan hanya mengulang yang belum.
                </Text>
              ) : null}
            </View>
          ) : null}

          {isTranslating ? (
            <View className="gap-2">
              <View className="flex-row items-center gap-2">
                <ActivityIndicator />
                <Text className="text-muted-foreground flex-1 text-sm" numberOfLines={1}>
                  {progress
                    ? `Menerjemahkan ${progress.done} dari ${progress.total} paragraf${
                        progress.batchCount > 1 ? ` · bagian ${progress.batchIndex}/${progress.batchCount}` : ''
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
                  <View className="bg-primary h-full rounded-full" style={{ width: `${percent}%` }} />
                </View>
              ) : null}
            </View>
          ) : (
            <View className="flex-row items-center gap-2">
              <Button className="flex-1" onPress={() => onTranslate()}>
                <Icon as={Languages} className="size-4" />
                <Text>{actionLabel}</Text>
              </Button>
              {isComplete ? (
                <Button variant="outline" onPress={() => onTranslate({ force: true })} accessibilityLabel="Terjemahkan ulang bagian ini">
                  <Icon as={RefreshCw} className="size-4" />
                  <Text>Ulangi</Text>
                </Button>
              ) : null}
            </View>
          )}
        </View>

        {isPdf ? (
          <ScrollView
            style={{ flexShrink: 1 }}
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
                  <View key={`${block.href}#${block.index}`} className="border-border bg-card gap-1 rounded-lg border p-3">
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
