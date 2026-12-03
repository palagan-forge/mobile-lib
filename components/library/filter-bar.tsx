import { Chip } from '@/components/ui/chip';
import type { BookFileType } from '@/lib/library/types';
import { ScrollView, View } from 'react-native';

export type FileTypeFilter = BookFileType | 'all';
export type GenreFilter = 'all' | string;

const TYPE_OPTIONS: { value: FileTypeFilter; label: string }[] = [
  { value: 'all', label: 'Semua' },
  { value: 'pdf', label: 'PDF' },
  { value: 'epub', label: 'EPUB' },
  { value: 'other', label: 'Lainnya' },
];

const ROW_STYLE = { gap: 8, paddingHorizontal: 16 };

type FilterBarProps = {
  fileType: FileTypeFilter;
  onFileTypeChange: (value: FileTypeFilter) => void;
  genres: string[];
  genre: GenreFilter;
  onGenreChange: (value: GenreFilter) => void;
};

export function FilterBar({
  fileType,
  onFileTypeChange,
  genres,
  genre,
  onGenreChange,
}: FilterBarProps) {
  return (
    <View className="gap-2 pb-3">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={ROW_STYLE}>
        {TYPE_OPTIONS.map((option) => (
          <Chip
            key={option.value}
            label={option.label}
            selected={fileType === option.value}
            onPress={() => onFileTypeChange(option.value)}
          />
        ))}
      </ScrollView>

      {genres.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={ROW_STYLE}>
          <Chip
            label="Semua genre"
            selected={genre === 'all'}
            onPress={() => onGenreChange('all')}
          />
          {genres.map((item) => (
            <Chip
              key={item}
              label={item}
              selected={genre === item}
              onPress={() => onGenreChange(item)}
            />
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}
