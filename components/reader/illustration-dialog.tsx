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
import { loadKenariImages } from '@/lib/ai/kenari-images';
import type { ImageSize, ImageStyle } from '@/lib/ai/types';
import { readImageSettings, writeImageSize, writeImageStyle } from '@/lib/image/settings';
import {
  buildIllustrationPrompt,
  IMAGE_SIZE_OPTIONS,
  IMAGE_STYLE_OPTIONS,
} from '@/lib/image/prompt';
import { illustrationQueue, type IllustrationState } from '@/lib/image/queue';
import type { BlockRef } from '@/lib/translate/batch';
import { activateKeepAwake, deactivateKeepAwake } from 'expo-keep-awake';
import { useRouter } from 'expo-router';
import { AlertCircle, ImageIcon, Settings, Sparkles, Square } from 'lucide-react-native';
import * as React from 'react';
import { ActivityIndicator, Image, ScrollView, View } from 'react-native';

const KEEP_AWAKE_TAG = 'ml-illustration';

/** Aspect ratio of the preview, so the box does not jump when the picture lands. */
const PREVIEW_RATIO: Record<ImageSize, number> = {
  portrait: 3 / 4,
  square: 1,
  landscape: 3 / 2,
};

export type IllustrationSaveInput = {
  dataUrl: string;
  prompt: string;
  model: string;
  size: ImageSize;
  style: ImageStyle;
  quote: string;
  anchor: BlockRef;
};

type IllustrationDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bookId: string;
  bookTitle: string;
  chapter: string | null;
  /** The passage and the paragraph the picture will sit after. */
  target: { quote: string; anchor: BlockRef } | null;
  /** Writes the file and the row, then shows it in the page. May throw. */
  onSave: (input: IllustrationSaveInput) => Promise<void>;
};

/**
 * Generates one picture for a selected passage. The request runs in the
 * app-wide illustration queue, so closing this dialog does not lose a picture
 * that may still be a minute away; reopening shows it again.
 */
export function IllustrationDialog({
  open,
  onOpenChange,
  bookId,
  bookTitle,
  chapter,
  target,
  onSave,
}: IllustrationDialogProps) {
  const router = useRouter();
  const maxHeight = useDialogMaxHeight();
  const [size, setSize] = React.useState<ImageSize>('portrait');
  const [style, setStyle] = React.useState<ImageStyle>('fantasy');
  const [extra, setExtra] = React.useState('');
  const [model, setModel] = React.useState('');
  const [priceLabel, setPriceLabel] = React.useState<string | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [isSaving, setIsSaving] = React.useState(false);
  const [contentHeight, setContentHeight] = React.useState(0);
  const [job, setJob] = React.useState<IllustrationState>(() => illustrationQueue.getState());

  React.useEffect(() => {
    const unsubscribe = illustrationQueue.subscribe(setJob);
    return unsubscribe;
  }, []);

  const isRunning = job.status === 'running';
  const result = job.status === 'done' ? job.result : null;

  React.useEffect(() => {
    if (!isRunning) {
      return;
    }

    void activateKeepAwake(KEEP_AWAKE_TAG);

    return () => {
      void deactivateKeepAwake(KEEP_AWAKE_TAG);
    };
  }, [isRunning]);

  // Opening loads the defaults and the price; a finished picture is kept only
  // while it still answers the passage on screen.
  React.useEffect(() => {
    if (!open) {
      return;
    }

    const pending = illustrationQueue.getState();

    if (
      pending.status !== 'running' &&
      pending.request &&
      target &&
      (pending.request.href !== target.anchor.href ||
        pending.request.blockIndex !== target.anchor.index ||
        pending.request.quote !== target.quote)
    ) {
      illustrationQueue.reset();
    }

    let alive = true;
    setSaveError(null);
    setExtra('');

    void (async () => {
      try {
        const settings = await readImageSettings();

        if (alive) {
          setSize(settings.size);
          setStyle(settings.style);
          setModel(settings.model);
        }

        const setup = await loadKenariImages();

        if (!alive) {
          return;
        }

        if (!setup.provider) {
          setProblem(setup.problem);
          return;
        }

        setProblem(null);

        const models = await setup.provider.listModels();
        const current = models.find((item) => item.id === (settings.model || setup.model));

        if (alive) {
          setPriceLabel(current?.priceLabel ?? null);
        }
      } catch (error) {
        if (alive) {
          setProblem(error instanceof Error ? error.message : String(error));
        }
      }
    })();

    return () => {
      alive = false;
    };
  }, [open]);

  function changeSize(next: ImageSize) {
    setSize(next);
    void writeImageSize(next);
  }

  function changeStyle(next: ImageStyle) {
    setStyle(next);
    void writeImageStyle(next);
  }

  async function generate() {
    if (!target) {
      return;
    }

    setSaveError(null);

    const setup = await loadKenariImages();

    if (!setup.provider) {
      setProblem(setup.problem);
      return;
    }

    const prompt = buildIllustrationPrompt({
      quote: target.quote,
      bookTitle,
      chapter,
      style,
      extra,
    });

    void illustrationQueue.start({
      bookId,
      bookTitle,
      href: target.anchor.href,
      blockIndex: target.anchor.index,
      sourceHash: target.anchor.hash,
      quote: target.quote,
      chapter,
      style,
      size,
      prompt,
      provider: setup.provider,
      model: setup.model || model,
    });
  }

  async function save() {
    if (!target || !result) {
      return;
    }

    setIsSaving(true);
    setSaveError(null);

    // The chips may have moved since the request went out: store what the
    // picture was actually asked for, not what is selected now.
    const used = job.request;

    try {
      await onSave({
        dataUrl: result.dataUrl,
        prompt:
          used?.prompt ??
          buildIllustrationPrompt({ quote: target.quote, bookTitle, chapter, style, extra }),
        model: result.model,
        size: used?.size ?? size,
        style: used?.style ?? style,
        quote: target.quote,
        anchor: target.anchor,
      });
      illustrationQueue.reset();
      onOpenChange(false);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0">
        <ScrollView
          style={{
            height: contentHeight > 0 ? Math.min(contentHeight, maxHeight) : undefined,
            maxHeight,
          }}
          contentContainerStyle={{ gap: 12, padding: 24 }}
          onContentSizeChange={(_width, height) => {
            if (Math.abs(height - contentHeight) > 1) {
              setContentHeight(height);
            }
          }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator>
          <DialogHeader>
            <DialogTitle className="pr-6">Ilustrasi</DialogTitle>
            <DialogDescription>
              Dibuat dari kutipan yang dipilih dan disisipkan ke halaman setelah paragrafnya.
            </DialogDescription>
          </DialogHeader>

          {target ? (
            <View className="border-border bg-card rounded-lg border p-3">
              <Text className="text-muted-foreground text-xs leading-4" numberOfLines={3}>
                “{target.quote}”
              </Text>
            </View>
          ) : (
            <View className="border-border items-center gap-2 rounded-lg border border-dashed px-4 py-6">
              <Icon as={ImageIcon} className="text-muted-foreground size-5" />
              <Text className="text-muted-foreground text-center text-sm">
                Pilih paragraf di halaman dulu, lalu tekan Ilustrasi.
              </Text>
            </View>
          )}

          <View className="gap-1.5">
            <Label htmlFor="illustration-extra">Arahan tambahan (opsional)</Label>
            <Input
              id="illustration-extra"
              value={extra}
              onChangeText={setExtra}
              placeholder="mis. malam hujan, dua orang di perahu kecil, sudut rendah"
              multiline
              numberOfLines={3}
              textAlignVertical="top"
              maxLength={600}
              editable={!isRunning}
              className="h-24 py-2"
            />
            <Text className="text-muted-foreground text-xs leading-4">
              Ikut dikirim bersama kutipan. Berguna saat adegan di teks masih terlalu umum.
            </Text>
          </View>

          <View className="gap-1.5">
            <Text className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
              Gaya
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {IMAGE_STYLE_OPTIONS.map((option) => (
                <Chip
                  key={option.value}
                  label={option.label}
                  selected={style === option.value}
                  onPress={() => changeStyle(option.value)}
                />
              ))}
            </View>
          </View>

          <View className="gap-1.5">
            <Text className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
              Ukuran
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {IMAGE_SIZE_OPTIONS.map((option) => (
                <Chip
                  key={option.value}
                  label={option.label}
                  selected={size === option.value}
                  onPress={() => changeSize(option.value)}
                />
              ))}
            </View>
            <Text className="text-muted-foreground text-xs leading-4">
              {IMAGE_SIZE_OPTIONS.find((option) => option.value === size)?.hint ?? ''}
            </Text>
          </View>

          {problem ? (
            <View className="border-destructive/30 bg-destructive/10 gap-2 rounded-lg border p-3">
              <View className="flex-row items-start gap-2">
                <Icon as={AlertCircle} className="text-destructive mt-0.5 size-4 shrink-0" />
                <Text className="text-destructive flex-1 text-xs leading-4">{problem}</Text>
              </View>
              <View className="flex-row items-center gap-3">
                <View className="flex-row items-center gap-1">
                  <Icon as={Settings} className="text-primary size-3.5" />
                  <Text
                    className="text-primary text-xs font-medium"
                    onPress={() => router.push('/settings/ai-provider')}>
                    Buka pengaturan
                  </Text>
                </View>
              </View>
            </View>
          ) : null}

          {model ? (
            <Text className="text-muted-foreground text-xs leading-4">
              Model gambar: {model}
              {priceLabel ? ` · ${priceLabel}` : ''}
            </Text>
          ) : null}

          {result ? (
            <View className="gap-2">
              <Image
                source={{ uri: result.dataUrl }}
                resizeMode="cover"
                accessibilityLabel="Pratinjau ilustrasi"
                style={{
                  width: '100%',
                  aspectRatio: PREVIEW_RATIO[size],
                  borderRadius: 10,
                  backgroundColor: '#00000010',
                }}
              />
              <View className="flex-row gap-2">
                <Button
                  className="flex-1"
                  onPress={() => void save()}
                  disabled={isSaving || !target}>
                  {isSaving ? <ActivityIndicator /> : <Icon as={Sparkles} className="size-4" />}
                  <Text>{isSaving ? 'Menyimpan' : 'Sisipkan ke buku'}</Text>
                </Button>
                <Button variant="outline" onPress={() => void generate()} disabled={isSaving}>
                  <Text>Ulangi</Text>
                </Button>
              </View>
            </View>
          ) : isRunning ? (
            <View className="gap-2">
              <View className="flex-row items-center gap-2">
                <ActivityIndicator />
                <Text className="text-muted-foreground flex-1 text-sm">
                  Membuat ilustrasi... bisa sampai beberapa menit.
                </Text>
              </View>
              <Button variant="outline" onPress={() => illustrationQueue.cancel()}>
                <Icon as={Square} className="size-3.5" />
                <Text>Batal</Text>
              </Button>
            </View>
          ) : (
            <Button onPress={() => void generate()} disabled={!target}>
              <Icon as={Sparkles} className="size-4" />
              <Text>Buat ilustrasi</Text>
            </Button>
          )}

          {job.status === 'error' && job.error ? (
            <Text className="text-destructive text-xs leading-4">{job.error}</Text>
          ) : null}

          {saveError ? (
            <Text className="text-destructive text-xs leading-4">{saveError}</Text>
          ) : null}
        </ScrollView>
      </DialogContent>
    </Dialog>
  );
}
