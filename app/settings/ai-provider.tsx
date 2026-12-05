import { ModelPickerDialog } from '@/components/settings/model-picker-dialog';
import { ThemeToggle } from '@/components/theme-toggle';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Text } from '@/components/ui/text';
import { DEFAULT_TARGET_LANGUAGE, TARGET_LANGUAGES } from '@/lib/ai/languages';
import {
  createKenariProvider,
  KENARI_API_KEY,
  KENARI_DEFAULT_CONFIG,
  KENARI_LABEL,
  readKenariConfig,
  type KenariConfig,
} from '@/lib/ai/kenari';
import { createKenariImageProvider } from '@/lib/ai/kenari-images';
import { readSecret, writeSecret } from '@/lib/ai/secure-store';
import type { ImageSize, ImageStyle } from '@/lib/ai/types';
import { readSetting, SETTING_KEYS, writeSetting } from '@/lib/db/settings';
import {
  DEFAULT_IMAGE_SIZE,
  DEFAULT_IMAGE_STYLE,
  IMAGE_SIZE_OPTIONS,
  IMAGE_STYLE_OPTIONS,
} from '@/lib/image/prompt';
import {
  readImageSettings,
  writeImageModel,
  writeImageSize,
  writeImageStyle,
} from '@/lib/image/settings';
import { getErrorMessage } from '@/lib/library/errors';
import { cn } from '@/lib/utils';
import { useRouter } from 'expo-router';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Languages,
  PlugZap,
  Save,
  Trash2,
  Wifi,
  X,
} from 'lucide-react-native';
import * as React from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const REASONING_OPTIONS: { value: KenariConfig['reasoningEffort']; label: string }[] = [
  { value: '', label: 'Bawaan' },
  { value: 'none', label: 'Mati' },
  { value: 'low', label: 'Rendah' },
  { value: 'medium', label: 'Sedang' },
  { value: 'high', label: 'Tinggi' },
];

const REASONING_HINTS: Record<KenariConfig['reasoningEffort'], string> = {
  '': 'Ikuti bawaan model.',
  none: 'Untuk menerjemahkan: lebih cepat dan lebih murah.',
  low: 'Jawaban singkat, sedikit pertimbangan.',
  medium: 'Seimbang antara kecepatan dan ketelitian.',
  high: 'Paling teliti, paling lambat dan mahal.',
};

type Busy = 'save' | 'models' | 'probe' | null;
type Status = { kind: 'ok' | 'error'; text: string } | null;

/** Every setting on this screen, kept as one draft until the reader saves it. */
type Draft = {
  config: KenariConfig;
  targetLang: string;
  autoChapter: boolean;
  imageModel: string;
  imageSize: ImageSize;
  imageStyle: ImageStyle;
};

const EMPTY_DRAFT: Draft = {
  config: KENARI_DEFAULT_CONFIG,
  targetLang: DEFAULT_TARGET_LANGUAGE,
  autoChapter: false,
  imageModel: '',
  imageSize: DEFAULT_IMAGE_SIZE,
  imageStyle: DEFAULT_IMAGE_STYLE,
};

async function readDraft(): Promise<Draft> {
  const [config, language, autoChapter, image] = await Promise.all([
    readKenariConfig(),
    readSetting<string | null>(SETTING_KEYS.targetLanguage),
    readSetting<boolean | null>(SETTING_KEYS.autoTranslateChapter),
    readImageSettings(),
  ]);

  return {
    config,
    targetLang: language?.trim() || DEFAULT_TARGET_LANGUAGE,
    autoChapter: autoChapter ?? false,
    imageModel: image.model,
    imageSize: image.size,
    imageStyle: image.style,
  };
}

/** Trims what should never reach the API with stray spaces, and fills an empty base URL. */
function normalizeDraft(draft: Draft): Draft {
  return {
    ...draft,
    config: {
      ...draft.config,
      baseUrl: draft.config.baseUrl.trim() || KENARI_DEFAULT_CONFIG.baseUrl,
      model: draft.config.model.trim(),
    },
    imageModel: draft.imageModel.trim(),
  };
}

function isSameDraft(left: Draft, right: Draft): boolean {
  return (
    left.config.baseUrl === right.config.baseUrl &&
    left.config.model === right.config.model &&
    left.config.reasoningEffort === right.config.reasoningEffort &&
    left.targetLang === right.targetLang &&
    left.autoChapter === right.autoChapter &&
    left.imageModel === right.imageModel &&
    left.imageSize === right.imageSize &&
    left.imageStyle === right.imageStyle
  );
}

function SettingsCard({
  icon,
  title,
  hint,
  children,
}: {
  icon: React.ComponentProps<typeof Icon>['as'];
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <View className="border-border bg-card gap-4 rounded-xl border p-4">
      <View className="gap-1">
        <View className="flex-row items-center gap-2">
          <Icon as={icon} className="text-muted-foreground size-4" />
          <Text className="text-sm font-semibold">{title}</Text>
        </View>
        {hint ? <Text className="text-muted-foreground text-xs leading-4">{hint}</Text> : null}
      </View>
      {children}
    </View>
  );
}

function Field({
  label,
  htmlFor,
  hint,
  aside,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <View className="gap-1.5">
      <View className="flex-row items-center justify-between gap-2">
        <Label htmlFor={htmlFor}>{label}</Label>
        {aside}
      </View>
      {children}
      {hint ? <Text className="text-muted-foreground text-xs leading-4">{hint}</Text> : null}
    </View>
  );
}

export default function AiProviderSettingsScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [draft, setDraft] = React.useState<Draft>(EMPTY_DRAFT);
  const [saved, setSaved] = React.useState<Draft>(EMPTY_DRAFT);
  const [loaded, setLoaded] = React.useState(false);
  const [hasKey, setHasKey] = React.useState(false);
  const [apiKeyDraft, setApiKeyDraft] = React.useState('');
  const [showKey, setShowKey] = React.useState(false);
  const [models, setModels] = React.useState<string[] | null>(null);
  const [isPickerOpen, setIsPickerOpen] = React.useState(false);
  const [imageModels, setImageModels] = React.useState<
    { id: string; priceLabel: string | null }[] | null
  >(null);
  const [isImagePickerOpen, setIsImagePickerOpen] = React.useState(false);
  const [imageBusy, setImageBusy] = React.useState(false);
  const [busy, setBusy] = React.useState<Busy>(null);
  const [status, setStatus] = React.useState<Status>(null);

  React.useEffect(() => {
    let alive = true;

    void (async () => {
      try {
        const [next, key] = await Promise.all([readDraft(), readSecret(KENARI_API_KEY)]);

        if (!alive) {
          return;
        }

        setDraft(next);
        setSaved(next);
        setHasKey(Boolean(key));
      } catch (error) {
        if (alive) {
          setStatus({ kind: 'error', text: getErrorMessage(error) });
        }
      } finally {
        if (alive) {
          setLoaded(true);
        }
      }
    })();

    return () => {
      alive = false;
    };
  }, []);

  const dirty = apiKeyDraft.trim().length > 0 || !isSameDraft(draft, saved);

  function patchDraft(patch: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setStatus(null);
  }

  function patchConfig(patch: Partial<KenariConfig>) {
    setDraft((current) => ({ ...current, config: { ...current.config, ...patch } }));
    setStatus(null);
  }

  /** The typed key wins over the saved one, so a new key can be tested before it is kept. */
  async function resolveKey(): Promise<string | null> {
    const typed = apiKeyDraft.trim();

    return typed || (await readSecret(KENARI_API_KEY));
  }

  async function run(kind: Exclude<Busy, null>, task: () => Promise<void>) {
    if (busy) {
      return;
    }

    setBusy(kind);
    setStatus(null);

    try {
      await task();
    } catch (error) {
      setStatus({ kind: 'error', text: getErrorMessage(error) });
    } finally {
      setBusy(null);
    }
  }

  async function loadImageModels() {
    if (imageBusy) {
      return;
    }

    setImageBusy(true);
    setStatus(null);

    try {
      const key = await resolveKey();

      if (!key) {
        setStatus({ kind: 'error', text: 'Isi API key terlebih dahulu.' });
        return;
      }

      const config = normalizeDraft(draft).config;
      const list = await createKenariImageProvider(
        config,
        key,
        draft.imageModel.trim()
      ).listModels();

      if (list.length === 0) {
        setStatus({ kind: 'error', text: 'Katalog tidak memuat model gambar.' });
        return;
      }

      setImageModels(list);
      setIsImagePickerOpen(true);
      setStatus({ kind: 'ok', text: `${list.length} model gambar tersedia.` });
    } catch (error) {
      setStatus({ kind: 'error', text: getErrorMessage(error) });
    } finally {
      setImageBusy(false);
    }
  }

  function pickImageModel(model: string) {
    patchDraft({ imageModel: model });
    setIsImagePickerOpen(false);
  }

  function handleSave() {
    if (!dirty || busy) {
      return;
    }

    void run('save', async () => {
      const clean = normalizeDraft(draft);

      await Promise.all([
        writeSetting(SETTING_KEYS.kenariConfig, clean.config),
        writeSetting(SETTING_KEYS.activeProvider, 'kenari'),
        writeSetting(SETTING_KEYS.targetLanguage, clean.targetLang),
        writeSetting(SETTING_KEYS.autoTranslateChapter, clean.autoChapter),
        writeImageModel(clean.imageModel),
        writeImageSize(clean.imageSize),
        writeImageStyle(clean.imageStyle),
      ]);

      const key = apiKeyDraft.trim();

      if (key) {
        await writeSecret(KENARI_API_KEY, key);
        setHasKey(true);
        setApiKeyDraft('');
      }

      setDraft(clean);
      setSaved(clean);
      setStatus({ kind: 'ok', text: 'Pengaturan tersimpan.' });
    });
  }

  function handleRemoveKey() {
    void run('save', async () => {
      await writeSecret(KENARI_API_KEY, '');
      setHasKey(false);
      setApiKeyDraft('');
      setModels(null);
      setStatus({ kind: 'ok', text: 'API key dihapus dari perangkat.' });
    });
  }

  function handleLoadModels() {
    void run('models', async () => {
      const key = await resolveKey();

      if (!key) {
        setStatus({ kind: 'error', text: 'Isi API key terlebih dahulu.' });
        return;
      }

      const config = normalizeDraft(draft).config;
      const list = await createKenariProvider(config, key).listModels?.();

      if (!list || list.length === 0) {
        setStatus({ kind: 'error', text: 'Kenari tidak mengembalikan daftar model.' });
        return;
      }

      setModels(list);
      setIsPickerOpen(true);
      setStatus({ kind: 'ok', text: `${list.length} model tersedia.` });
    });
  }

  function handlePickModel(model: string) {
    patchConfig({ model });
    setIsPickerOpen(false);
    setStatus({ kind: 'ok', text: `Model ${model} dipilih. Tekan Simpan untuk menyimpan.` });
  }

  function handleProbe() {
    void run('probe', async () => {
      const key = await resolveKey();

      if (!key) {
        setStatus({ kind: 'error', text: 'Isi API key terlebih dahulu.' });
        return;
      }

      const config = normalizeDraft(draft).config;

      if (!config.model) {
        setStatus({ kind: 'error', text: 'Pilih model terlebih dahulu.' });
        return;
      }

      const result = await createKenariProvider(config, key).probe();
      setStatus({
        kind: 'ok',
        text: `Terhubung · ${result.model} · ${(result.latencyMs / 1000).toFixed(1)} dtk`,
      });
    });
  }

  function leave() {
    if (router.canGoBack()) {
      router.back();
      return;
    }

    router.replace('/');
  }

  function goBack() {
    if (dirty && !busy) {
      Alert.alert('Buang perubahan?', 'Perubahan pada halaman ini belum disimpan.', [
        { text: 'Batal', style: 'cancel' },
        { text: 'Buang', style: 'destructive', onPress: leave },
      ]);
      return;
    }

    leave();
  }

  const imagePrice = imageModels?.find((item) => item.id === draft.imageModel)?.priceLabel;
  const imageHint = imageModels
    ? imagePrice
      ? `Harga ${imagePrice}.`
      : 'Harga per gambar tertera di katalog Kenari.'
    : 'Katalog berisi model yang mendukung endpoint gambar.';

  return (
    <View className="bg-background flex-1">
      <View
        className="border-border bg-background flex-row items-center gap-1 border-b px-2 pb-2"
        style={{ paddingTop: insets.top + 4 }}>
        <Button variant="ghost" size="icon" accessibilityLabel="Kembali" onPress={goBack}>
          <Icon as={ArrowLeft} className="size-5" />
        </Button>
        <View className="flex-1 gap-0.5">
          <Text className="text-base font-semibold" numberOfLines={1}>
            Pengaturan
          </Text>
          <Text className="text-muted-foreground text-xs" numberOfLines={1}>
            AI, ilustrasi, dan terjemahan
          </Text>
        </View>
        <ThemeToggle />
      </View>

      {!loaded ? (
        <View className="flex-1 items-center justify-center gap-3">
          <ActivityIndicator color="#8b8b8b" />
          <Text className="text-muted-foreground text-sm">Memuat pengaturan...</Text>
        </View>
      ) : (
        <>
          <ScrollView
            className="flex-1"
            contentContainerStyle={{ padding: 16, paddingBottom: 24, gap: 16 }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}>
            <SettingsCard
              icon={Wifi}
              title="Koneksi AI"
              hint="Dipakai untuk menerjemahkan teks dan membuat ilustrasi. Perubahan berlaku setelah disimpan.">
              <View className="flex-row items-center justify-between gap-3">
                <View className="flex-1 gap-0.5">
                  <Text className="text-sm font-medium">Provider</Text>
                  <Text className="text-muted-foreground text-xs leading-4">
                    Kompatibel dengan API OpenAI.
                  </Text>
                </View>
                <Badge variant="secondary">
                  <Text>{KENARI_LABEL}</Text>
                </Badge>
              </View>

              <Separator />

              <Field label="Base URL" htmlFor="kenari-base-url">
                <Input
                  id="kenari-base-url"
                  value={draft.config.baseUrl}
                  onChangeText={(text) => patchConfig({ baseUrl: text })}
                  placeholder={KENARI_DEFAULT_CONFIG.baseUrl}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  editable={!busy}
                />
              </Field>

              <Field
                label="API key"
                htmlFor="kenari-api-key"
                aside={
                  hasKey ? (
                    <Badge variant="secondary">
                      <Text>Tersimpan</Text>
                    </Badge>
                  ) : null
                }
                hint={
                  hasKey
                    ? 'Key tersimpan aman di perangkat. Biarkan kosong untuk tetap memakainya.'
                    : 'Disimpan aman di perangkat, tidak pernah masuk ke buku.'
                }>
                <Input
                  id="kenari-api-key"
                  value={apiKeyDraft}
                  onChangeText={(text) => {
                    setApiKeyDraft(text);
                    setStatus(null);
                  }}
                  placeholder={hasKey ? 'Ganti API key (opsional)' : 'Tempel API key Kenari'}
                  secureTextEntry={!showKey}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="visible-password"
                  editable={!busy}
                />
                <View className="flex-row flex-wrap items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="px-2"
                    disabled={Boolean(busy)}
                    onPress={() => setShowKey((value) => !value)}>
                    <Icon as={showKey ? EyeOff : Eye} className="size-3.5" />
                    <Text>{showKey ? 'Sembunyikan' : 'Tampilkan'}</Text>
                  </Button>
                  {hasKey ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="px-2"
                      disabled={Boolean(busy)}
                      onPress={handleRemoveKey}>
                      <Icon as={Trash2} className="text-destructive size-3.5" />
                      <Text className="text-destructive">Hapus key</Text>
                    </Button>
                  ) : null}
                </View>
              </Field>

              <Field
                label="Model"
                htmlFor="kenari-model"
                hint={
                  models
                    ? `${models.length} model dimuat. Ketuk Pilih model untuk menggantinya, atau ketik nama model sendiri.`
                    : 'Muat katalog dari Kenari, atau ketik nama model sendiri.'
                }>
                <Input
                  id="kenari-model"
                  value={draft.config.model}
                  onChangeText={(text) => patchConfig({ model: text })}
                  placeholder="mis. gemini-flash-latest"
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!busy}
                />
                <Button
                  variant="outline"
                  size="sm"
                  className="self-start"
                  disabled={Boolean(busy)}
                  onPress={models ? () => setIsPickerOpen(true) : handleLoadModels}>
                  {busy === 'models' ? (
                    <ActivityIndicator size="small" />
                  ) : (
                    <Icon as={Download} className="size-3.5" />
                  )}
                  <Text>{models ? `Pilih model (${models.length})` : 'Muat katalog model'}</Text>
                </Button>
              </Field>

              <View className="gap-1.5">
                <Label>Reasoning</Label>
                <View className="flex-row flex-wrap gap-2">
                  {REASONING_OPTIONS.map((option) => (
                    <Chip
                      key={option.value || 'default'}
                      label={option.label}
                      selected={draft.config.reasoningEffort === option.value}
                      disabled={Boolean(busy)}
                      onPress={() => patchConfig({ reasoningEffort: option.value })}
                    />
                  ))}
                </View>
                <Text className="text-muted-foreground text-xs leading-4">
                  {REASONING_HINTS[draft.config.reasoningEffort]}
                </Text>
              </View>

              <Separator />

              <View className="gap-1.5">
                <Button
                  variant="outline"
                  className="w-full"
                  disabled={Boolean(busy)}
                  onPress={handleProbe}>
                  {busy === 'probe' ? (
                    <ActivityIndicator size="small" />
                  ) : (
                    <Icon as={PlugZap} className="size-4" />
                  )}
                  <Text>Tes koneksi</Text>
                </Button>
                <Text className="text-muted-foreground text-center text-xs leading-4">
                  Menguji base URL, API key, dan model yang sedang diisi.
                </Text>
              </View>
            </SettingsCard>

            <SettingsCard
              icon={ImageIcon}
              title="Ilustrasi"
              hint="Gambar dibuat dari kutipan buku, memakai koneksi Kenari di atas.">
              <Field label="Model gambar" htmlFor="image-model" hint={imageHint}>
                <Input
                  id="image-model"
                  value={draft.imageModel}
                  onChangeText={(text) => patchDraft({ imageModel: text })}
                  placeholder="mis. gpt-image-2"
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!busy}
                />
                <Button
                  variant="outline"
                  size="sm"
                  className="self-start"
                  disabled={imageBusy || Boolean(busy)}
                  onPress={() => void loadImageModels()}>
                  {imageBusy ? (
                    <ActivityIndicator size="small" />
                  ) : (
                    <Icon as={Download} className="size-3.5" />
                  )}
                  <Text>
                    {imageModels ? `Pilih model (${imageModels.length})` : 'Muat katalog gambar'}
                  </Text>
                </Button>
              </Field>

              <View className="gap-1.5">
                <Label>Ukuran bawaan</Label>
                <View className="flex-row flex-wrap gap-2">
                  {IMAGE_SIZE_OPTIONS.map((option) => (
                    <Chip
                      key={option.value}
                      label={option.label}
                      selected={draft.imageSize === option.value}
                      disabled={Boolean(busy)}
                      onPress={() => patchDraft({ imageSize: option.value })}
                    />
                  ))}
                </View>
                <Text className="text-muted-foreground text-xs leading-4">
                  {IMAGE_SIZE_OPTIONS.find((option) => option.value === draft.imageSize)?.hint ??
                    ''}
                </Text>
              </View>

              <View className="gap-1.5">
                <Label>Gaya bawaan</Label>
                <View className="flex-row flex-wrap gap-2">
                  {IMAGE_STYLE_OPTIONS.map((option) => (
                    <Chip
                      key={option.value}
                      label={option.label}
                      selected={draft.imageStyle === option.value}
                      disabled={Boolean(busy)}
                      onPress={() => patchDraft({ imageStyle: option.value })}
                    />
                  ))}
                </View>
              </View>
            </SettingsCard>

            <SettingsCard
              icon={Languages}
              title="Terjemahan"
              hint="Berlaku untuk semua buku di perpustakaan.">
              <View className="gap-1.5">
                <Label>Bahasa tujuan</Label>
                <View className="flex-row flex-wrap gap-2">
                  {TARGET_LANGUAGES.map((language) => (
                    <Chip
                      key={language.code}
                      label={language.label}
                      selected={language.code === draft.targetLang}
                      disabled={Boolean(busy)}
                      onPress={() => patchDraft({ targetLang: language.code })}
                    />
                  ))}
                </View>
              </View>

              <View className="gap-1.5">
                <Label>Terjemahkan bab otomatis</Label>
                <View className="flex-row gap-2">
                  <Chip
                    label="Aktif"
                    selected={draft.autoChapter}
                    disabled={Boolean(busy)}
                    onPress={() => patchDraft({ autoChapter: true })}
                  />
                  <Chip
                    label="Nonaktif"
                    selected={!draft.autoChapter}
                    disabled={Boolean(busy)}
                    onPress={() => patchDraft({ autoChapter: false })}
                  />
                </View>
                <Text className="text-muted-foreground text-xs leading-4">
                  Setiap bab yang dibuka langsung diterjemahkan ke bahasa tujuan. Nyaman, tetapi
                  memakai kuota API tanpa kamu menekan apa pun.
                </Text>
              </View>
            </SettingsCard>
          </ScrollView>

          <View
            className="border-border bg-background gap-2 border-t px-4 pt-3"
            style={{ paddingBottom: Math.max(insets.bottom, 12) }}>
            {status ? (
              <View
                className={cn(
                  'flex-row items-start gap-2 rounded-lg border px-3 py-2',
                  status.kind === 'error'
                    ? 'border-destructive/30 bg-destructive/10'
                    : 'border-border bg-muted'
                )}>
                <Icon
                  as={status.kind === 'error' ? AlertCircle : CheckCircle2}
                  className={cn(
                    'mt-0.5 size-4',
                    status.kind === 'error' ? 'text-destructive' : 'text-muted-foreground'
                  )}
                />
                <Text
                  className={cn(
                    'flex-1 text-xs leading-4',
                    status.kind === 'error' && 'text-destructive'
                  )}>
                  {status.text}
                </Text>
                <Pressable
                  onPress={() => setStatus(null)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Tutup pesan">
                  <Icon as={X} className="text-muted-foreground size-3.5" />
                </Pressable>
              </View>
            ) : null}

            <Button
              size="lg"
              className="w-full"
              disabled={!dirty || Boolean(busy)}
              accessibilityLabel="Simpan perubahan"
              onPress={handleSave}>
              {busy === 'save' ? (
                <ActivityIndicator size="small" />
              ) : (
                <Icon as={dirty ? Save : Check} className="size-4" />
              )}
              <Text>
                {busy === 'save'
                  ? 'Menyimpan...'
                  : dirty
                    ? 'Simpan perubahan'
                    : 'Tidak ada perubahan'}
              </Text>
            </Button>
          </View>
        </>
      )}

      <ModelPickerDialog
        open={isPickerOpen}
        onOpenChange={setIsPickerOpen}
        models={models ?? []}
        selected={draft.config.model}
        providerLabel={KENARI_LABEL}
        onPick={handlePickModel}
      />
      <ModelPickerDialog
        open={isImagePickerOpen}
        onOpenChange={setIsImagePickerOpen}
        models={(imageModels ?? []).map((item) => item.id)}
        selected={draft.imageModel}
        providerLabel={`${KENARI_LABEL} · gambar`}
        onPick={pickImageModel}
      />
    </View>
  );
}
