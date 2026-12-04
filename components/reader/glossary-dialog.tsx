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
import { Label } from '@/components/ui/label';
import { Text } from '@/components/ui/text';
import { findTargetLanguage } from '@/lib/ai/languages';
import { deleteTerm, listTerms, upsertTerms } from '@/lib/db/translations';
import { getErrorMessage } from '@/lib/library/errors';
import type { TranslationTerm } from '@/lib/library/types';
import { Plus, SpellCheck, Trash2 } from 'lucide-react-native';
import * as React from 'react';
import { Pressable, ScrollView, View } from 'react-native';

type GlossaryDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bookId: string;
  /** The language the glossary belongs to; each language has its own names. */
  targetLang: string;
};

/**
 * The per-book glossary: the names the model already settled on, plus any the
 * reader adds by hand. It is folded into the prompt of every later request for
 * the same book and language, which is what keeps a character called Aria from
 * becoming Arya in chapter 20. Translations already stored are untouched — this
 * is for what gets translated next.
 */
export function GlossaryDialog({ open, onOpenChange, bookId, targetLang }: GlossaryDialogProps) {
  const [terms, setTerms] = React.useState<TranslationTerm[]>([]);
  const [source, setSource] = React.useState('');
  const [target, setTarget] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [isSaving, setIsSaving] = React.useState(false);

  const language = findTargetLanguage(targetLang);

  const load = React.useCallback(async () => {
    try {
      setTerms(await listTerms(bookId, targetLang));
    } catch (loadError) {
      setError(getErrorMessage(loadError));
    }
  }, [bookId, targetLang]);

  React.useEffect(() => {
    if (!open) {
      return;
    }

    setSource('');
    setTarget('');
    setError(null);
    void load();
  }, [open, load]);

  async function addTerm() {
    const cleanSource = source.trim();
    const cleanTarget = target.trim();

    if (!cleanSource || !cleanTarget) {
      setError('Isi nama aslinya dan terjemahannya.');
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      await upsertTerms(bookId, targetLang, [{ source: cleanSource, target: cleanTarget }]);
      setSource('');
      setTarget('');
      await load();
    } catch (saveError) {
      setError(getErrorMessage(saveError));
    } finally {
      setIsSaving(false);
    }
  }

  async function removeTerm(term: TranslationTerm) {
    setError(null);

    try {
      await deleteTerm(bookId, targetLang, term.source);
      await load();
    } catch (removeError) {
      setError(getErrorMessage(removeError));
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="p-0">
        <ScrollView
          style={{ flexShrink: 1 }}
          contentContainerStyle={{ gap: 12, padding: 24 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <DialogHeader className="pb-1">
            <DialogTitle className="pr-6">Glosarium</DialogTitle>
            <DialogDescription>
              Nama karakter dan istilah untuk bahasa {language.label}. Dipakai pada terjemahan
              berikutnya; bagian yang sudah tersimpan tidak berubah.
            </DialogDescription>
          </DialogHeader>

          <View className="gap-2">
            <View className="gap-1">
              <Label htmlFor="glossary-source">Nama asli</Label>
              <Input
                id="glossary-source"
                value={source}
                onChangeText={setSource}
                placeholder="Aria"
                autoCapitalize="words"
                autoCorrect={false}
              />
            </View>

            <View className="gap-1">
              <Label htmlFor="glossary-target">Terjemahan</Label>
              <Input
                id="glossary-target"
                value={target}
                onChangeText={setTarget}
                placeholder="Arya"
                autoCapitalize="words"
                autoCorrect={false}
              />
            </View>

            {error ? <Text className="text-destructive text-xs leading-4">{error}</Text> : null}

            <Button onPress={() => void addTerm()} disabled={isSaving}>
              <Icon as={Plus} className="size-4" />
              <Text>Tambah istilah</Text>
            </Button>
          </View>

          {terms.length === 0 ? (
            <View className="border-border items-center gap-2 rounded-lg border border-dashed px-4 py-6">
              <Icon as={SpellCheck} className="text-muted-foreground size-5" />
              <Text className="text-muted-foreground text-center text-sm">
                Belum ada istilah. Istilah yang dipakai model saat menerjemahkan akan muncul di
                sini, dan kamu bisa menambahkannya lebih dulu.
              </Text>
            </View>
          ) : (
            <View className="gap-1.5">
              <Text className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                {terms.length} istilah
              </Text>

              {terms.map((term) => (
                <View
                  key={term.source}
                  className="border-border flex-row items-center gap-2 rounded-lg border px-3 py-2">
                  <View className="flex-1">
                    <Text className="text-muted-foreground text-xs" numberOfLines={1}>
                      {term.source}
                    </Text>
                    <Text className="text-sm font-medium" numberOfLines={1}>
                      {term.target}
                    </Text>
                  </View>

                  <Pressable
                    onPress={() => void removeTerm(term)}
                    hitSlop={8}
                    className="active:bg-accent rounded-md p-1.5"
                    accessibilityRole="button"
                    accessibilityLabel={`Hapus istilah ${term.source}`}>
                    <Icon as={Trash2} className="text-muted-foreground size-4" />
                  </Pressable>
                </View>
              ))}
            </View>
          )}
        </ScrollView>
      </DialogContent>
    </Dialog>
  );
}
