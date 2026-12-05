import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
import { readSecret, writeSecret } from '@/lib/ai/secure-store';
import type { ProviderId } from '@/lib/ai/types';
import type { ImageSize, ImageStyle } from '@/lib/ai/types';
import { loadKenariImages } from '@/lib/ai/kenari-images';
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
import { readSetting, SETTING_KEYS, writeSetting } from '@/lib/db/settings';
import { getErrorMessage } from '@/lib/library/errors';
import { ThemeToggle } from '@/components/theme-toggle';
import { ModelPickerDialog } from '@/components/settings/model-picker-dialog';
import { useRouter } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import * as React from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** Every provider has its own setup, so the settings screen lists them here. */
const PROVIDERS: { id: ProviderId; label: string }[] = [{ id: 'kenari', label: KENARI_LABEL }];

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

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <View className="gap-3">
      <View className="gap-0.5">
        <Text className="text-base font-semibold">{title}</Text>
        {hint ? <Text className="text-muted-foreground text-sm leading-5">{hint}</Text> : null}
      </View>
      {children}
    </View>
  );
}

export default function AiProviderSettingsScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [activeProvider, setActiveProvider] = React.useState<ProviderId | null>(null);
  const [config, setConfig] = React.useState<KenariConfig>(KENARI_DEFAULT_CONFIG);
  const [hasKey, setHasKey] = React.useState(false);
  const [apiKeyDraft, setApiKeyDraft] = React.useState('');
  const [showKey, setShowKey] = React.useState(false);
  const [targetLang, setTargetLang] = React.useState(DEFAULT_TARGET_LANGUAGE);
  const [autoChapter, setAutoChapter] = React.useState(false);
  const [models, setModels] = React.useState<string[] | null>(null);
  const [isPickerOpen, setIsPickerOpen] = React.useState(false);
  const [imageModel, setImageModel] = React.useState('');
  const [imageModels, setImageModels] = React.useState<
    { id: string; priceLabel: string | null }[] | null
  >(null);
  const [imageSize, setImageSize] = React.useState<ImageSize>(DEFAULT_IMAGE_SIZE);
  const [imageStyle, setImageStyle] = React.useState<ImageStyle>(DEFAULT_IMAGE_STYLE);
  const [isImagePickerOpen, setIsImagePickerOpen] = React.useState(false);
  const [imageBusy, setImageBusy] = React.useState(false);
  const [busy, setBusy] = React.useState<Busy>(null);
  const [status, setStatus] = React.useState<Status>(null);

  React.useEffect(() => {
    let alive = true;

    void (async () => {
      const [active, saved, key, language, auto, image] = await Promise.all([
        readSetting<ProviderId | null>(SETTING_KEYS.activeProvider),
        readKenariConfig(),
        readSecret(KENARI_API_KEY),
        readSetting<string | null>(SETTING_KEYS.targetLanguage),
        readSetting<boolean | null>(SETTING_KEYS.autoTranslateChapter),
        readImageSettings(),
      ]);

      if (!alive) {
        return;
      }

      setActiveProvider(active);
      setConfig(saved);
      setHasKey(Boolean(key));
      setTargetLang(language?.trim() || DEFAULT_TARGET_LANGUAGE);
      setAutoChapter(auto ?? false);
      setImageModel(image.model);
      setImageSize(image.size);
      setImageStyle(image.style);
    })();

    return () => {
      alive = false;
    };
  }, []);

  async function loadImageModels() {
    setImageBusy(true);
    setStatus(null);

    try {
      const setup = await loadKenariImages();

      if (!setup.provider) {
        setStatus({ kind: 'error', text: setup.problem ?? 'Provider gambar belum siap.' });
        return;
      }

      const list = await setup.provider.listModels();

      if (list.length === 0) {
        setStatus({ kind: 'error', text: 'Katalog tidak memuat model gambar.' });
        return;
      }

      setImageModels(list);
      setIsImagePickerOpen(true);
    } catch (error) {
      setStatus({ kind: 'error', text: getErrorMessage(error) });
    } finally {
      setImageBusy(false);
    }
  }

  function pickImageModel(model: string) {
    setImageModel(model);
    setIsImagePickerOpen(false);
    void writeImageModel(model);
  }

  function handleImageSize(size: ImageSize) {
    setImageSize(size);
    void writeImageSize(size);
  }

  function handleImageStyle(style: ImageStyle) {
    setImageStyle(style);
    void writeImageStyle(style);
  }

  function patchConfig(patch: Partial<KenariConfig>) {
    setConfig((current) => ({ ...current, ...patch }));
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

  function handleSave() {
    void run('save', async () => {
      await writeSetting(SETTING_KEYS.kenariConfig, config);

      if (apiKeyDraft.trim()) {
        await writeSecret(KENARI_API_KEY, apiKeyDraft.trim());
        setHasKey(true);
        setApiKeyDraft('');
      }

      if (!activeProvider) {
        await writeSetting(SETTING_KEYS.activeProvider, 'kenari');
        setActiveProvider('kenari');
      }

      setStatus({ kind: 'ok', text: 'Pengaturan Kenari tersimpan.' });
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

      if (!config.model.trim()) {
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

  function handleProvider(id: ProviderId) {
    if (id !== activeProvider) {
      setActiveProvider(id);
      void writeSetting(SETTING_KEYS.activeProvider, id);
    }
  }

  function handleLanguage(code: string) {
    setTargetLang(code);
    void writeSetting(SETTING_KEYS.targetLanguage, code);
  }

  function handleAutoChapter(value: boolean) {
    setAutoChapter(value);
    void writeSetting(SETTING_KEYS.autoTranslateChapter, value);
  }

  function goBack() {
    if (router.canGoBack()) {
      router.back();
      return;
    }

    router.replace('/');
  }

  return (
    <View className="bg-background flex-1">
      <View
        className="border-border bg-background flex-row items-center gap-1 border-b px-2 pb-2"
        style={{ paddingTop: insets.top + 4 }}>
        <Button variant="ghost" size="icon" accessibilityLabel="Kembali" onPress={goBack}>
          <Icon as={ArrowLeft} className="size-5" />
        </Button>
        <Text className="flex-1 text-base font-semibold" numberOfLines={1}>
          AI Provider
        </Text>
        <ThemeToggle />
      </View>
      <ScrollView
        contentContainerStyle={{ paddingBottom: insets.bottom + 48 }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        <View className="gap-6 p-6">
          <Section
            title="Provider aktif"
            hint="Tiap provider punya cara pengaturan sendiri. Saat ini baru Kenari.">
            <View className="flex-row flex-wrap gap-2">
              {PROVIDERS.map((provider) => (
                <Chip
                  key={provider.id}
                  label={provider.label}
                  selected={activeProvider === provider.id}
                  onPress={() => handleProvider(provider.id)}
                />
              ))}
            </View>
          </Section>

          <Section
            title={KENARI_LABEL}
            hint="Kompatibel dengan API OpenAI. API key disimpan aman di perangkat dan tidak pernah masuk ke buku.">
            <View className="gap-4">
              <View className="gap-1.5">
                <Label htmlFor="kenari-base-url">Base URL</Label>
                <Input
                  id="kenari-base-url"
                  value={config.baseUrl}
                  onChangeText={(text) => patchConfig({ baseUrl: text })}
                  placeholder={KENARI_DEFAULT_CONFIG.baseUrl}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  editable={!busy}
                />
              </View>

              <View className="gap-1.5">
                <View className="flex-row items-center justify-between">
                  <Label htmlFor="kenari-api-key">API key</Label>
                  {hasKey && !apiKeyDraft ? (
                    <Badge variant="secondary">
                      <Text>Tersimpan</Text>
                    </Badge>
                  ) : null}
                </View>
                <Input
                  id="kenari-api-key"
                  value={apiKeyDraft}
                  onChangeText={(text) => {
                    setApiKeyDraft(text);
                    setStatus(null);
                  }}
                  placeholder={
                    hasKey
                      ? '••••••••••••••••  (biarkan kosong untuk memakai yang tersimpan)'
                      : 'Tempel API key Kenari'
                  }
                  secureTextEntry={!showKey}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="visible-password"
                  editable={!busy}
                />
                <View className="flex-row items-center gap-4">
                  <Button
                    variant="link"
                    size="sm"
                    className="px-0"
                    onPress={() => setShowKey((value) => !value)}>
                    <Text className="text-xs">{showKey ? 'Sembunyikan' : 'Tampilkan'}</Text>
                  </Button>
                  {hasKey ? (
                    <Button
                      variant="link"
                      size="sm"
                      className="px-0"
                      disabled={Boolean(busy)}
                      onPress={handleRemoveKey}>
                      <Text className="text-destructive text-xs">Hapus key</Text>
                    </Button>
                  ) : null}
                </View>
              </View>

              <View className="gap-1.5">
                <Label htmlFor="kenari-model">Model</Label>
                <View className="flex-row items-center gap-2">
                  <Input
                    id="kenari-model"
                    className="flex-1"
                    value={config.model}
                    onChangeText={(text) => patchConfig({ model: text.trim() })}
                    placeholder="mis. gemini-flash-latest"
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!busy}
                  />
                  <Button
                    variant="outline"
                    disabled={Boolean(busy)}
                    onPress={models ? () => setIsPickerOpen(true) : handleLoadModels}>
                    {busy === 'models' ? <ActivityIndicator /> : null}
                    <Text>{models ? `Pilih (${models.length})` : 'Muat model'}</Text>
                  </Button>
                </View>
                <Text className="text-muted-foreground text-xs leading-4">
                  {models
                    ? `Katalog ${models.length} model sudah dimuat; ketuk Pilih untuk membukanya, atau ketik nama model sendiri.`
                    : 'Ketuk "Muat model" untuk mengambil katalog dari Kenari, atau ketik nama model sendiri.'}
                </Text>
              </View>

              <View className="gap-1.5">
                <Label>Reasoning</Label>
                <View className="flex-row flex-wrap gap-2">
                  {REASONING_OPTIONS.map((option) => (
                    <Chip
                      key={option.value || 'default'}
                      label={option.label}
                      selected={config.reasoningEffort === option.value}
                      onPress={() => patchConfig({ reasoningEffort: option.value })}
                    />
                  ))}
                </View>
                <Text className="text-muted-foreground text-xs leading-4">
                  {REASONING_HINTS[config.reasoningEffort]}
                </Text>
              </View>

              {status ? (
                <View
                  className={`gap-0.5 rounded-lg border p-3 ${
                    status.kind === 'error'
                      ? 'border-destructive/30 bg-destructive/10'
                      : 'border-border bg-muted'
                  }`}>
                  <Text
                    className={`text-sm leading-5 ${status.kind === 'error' ? 'text-destructive' : ''}`}>
                    {status.text}
                  </Text>
                </View>
              ) : null}

              <View className="flex-row items-center gap-2">
                <Button
                  variant="outline"
                  className="flex-1"
                  disabled={Boolean(busy)}
                  onPress={handleProbe}>
                  {busy === 'probe' ? <ActivityIndicator /> : null}
                  <Text>Tes koneksi</Text>
                </Button>
                <Button className="flex-1" disabled={Boolean(busy)} onPress={handleSave}>
                  {busy === 'save' ? <ActivityIndicator /> : null}
                  <Text>Simpan</Text>
                </Button>
              </View>
            </View>
          </Section>

          <Section
            title="Gambar"
            hint="Ilustrasi dari kutipan. Memakai key dan base URL Kenari yang sama.">
            <View className="gap-1.5">
              <Label htmlFor="image-model">Model gambar</Label>
              <View className="flex-row items-center gap-2">
                <Input
                  id="image-model"
                  className="flex-1"
                  value={imageModel}
                  onChangeText={(text) => {
                    setImageModel(text.trim());
                    void writeImageModel(text);
                  }}
                  placeholder="mis. gpt-image-2"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <Button
                  variant="outline"
                  disabled={imageBusy}
                  onPress={() => void loadImageModels()}>
                  {imageBusy ? <ActivityIndicator /> : null}
                  <Text>{imageModels ? `Pilih (${imageModels.length})` : 'Muat model'}</Text>
                </Button>
              </View>
              <Text className="text-muted-foreground text-xs leading-4">
                {imageModels
                  ? `Katalog gambar dimuat. ${
                      imageModels.find((item) => item.id === imageModel)?.priceLabel
                        ? `Harga ${imageModels.find((item) => item.id === imageModel)?.priceLabel}.`
                        : 'Harga per gambar tertera di katalog Kenari.'
                    }`
                  : 'Ketuk "Muat model" untuk mengambil daftar model gambar dari Kenari.'}
              </Text>
            </View>

            <View className="gap-1.5">
              <Label>Ukuran bawaan</Label>
              <View className="flex-row flex-wrap gap-2">
                {IMAGE_SIZE_OPTIONS.map((option) => (
                  <Chip
                    key={option.value}
                    label={option.label}
                    selected={imageSize === option.value}
                    onPress={() => handleImageSize(option.value)}
                  />
                ))}
              </View>
              <Text className="text-muted-foreground text-xs leading-4">
                {IMAGE_SIZE_OPTIONS.find((option) => option.value === imageSize)?.hint ?? ''}
              </Text>
            </View>

            <View className="gap-1.5">
              <Label>Gaya bawaan</Label>
              <View className="flex-row flex-wrap gap-2">
                {IMAGE_STYLE_OPTIONS.map((option) => (
                  <Chip
                    key={option.value}
                    label={option.label}
                    selected={imageStyle === option.value}
                    onPress={() => handleImageStyle(option.value)}
                  />
                ))}
              </View>
            </View>
          </Section>

          <Section title="Terjemahan" hint="Disimpan segera setelah dipilih.">
            <View className="gap-1.5">
              <Label>Bahasa tujuan</Label>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 6, paddingRight: 16 }}>
                {TARGET_LANGUAGES.map((language) => (
                  <Chip
                    key={language.code}
                    label={language.label}
                    selected={language.code === targetLang}
                    onPress={() => handleLanguage(language.code)}
                  />
                ))}
              </ScrollView>
            </View>
            <View className="gap-1.5">
              <Label>Terjemahkan bab otomatis saat dibuka</Label>
              <View className="flex-row gap-2">
                <Chip
                  label="Aktif"
                  selected={autoChapter}
                  onPress={() => handleAutoChapter(true)}
                />
                <Chip
                  label="Nonaktif"
                  selected={!autoChapter}
                  onPress={() => handleAutoChapter(false)}
                />
              </View>
              <Text className="text-muted-foreground text-xs leading-4">
                Setiap bab yang dibuka langsung diterjemahkan ke bahasa tujuan. Nyaman, tetapi
                memakai kuota API tanpa kamu menekan apa pun.
              </Text>
            </View>
          </Section>
        </View>
      </ScrollView>

      <ModelPickerDialog
        open={isPickerOpen}
        onOpenChange={setIsPickerOpen}
        models={models ?? []}
        selected={config.model}
        providerLabel={KENARI_LABEL}
        onPick={handlePickModel}
      />
      <ModelPickerDialog
        open={isImagePickerOpen}
        onOpenChange={setIsImagePickerOpen}
        models={(imageModels ?? []).map((item) => item.id)}
        selected={imageModel}
        providerLabel={`${KENARI_LABEL} · gambar`}
        onPick={pickImageModel}
      />
    </View>
  );
}
