import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import { FileText } from 'lucide-react-native';
import * as React from 'react';
import { Image, View } from 'react-native';

type BookThumbnailProps = {
  uri: string | null;
  label?: string;
  className?: string;
  iconClassName?: string;
  labelClassName?: string;
};

/**
 * Book cover with a graceful fallback. Thumbnail files live in app storage and
 * can be missing after a manual cleanup, so a failed image must not leave a
 * blank card behind.
 */
export function BookThumbnail({
  uri,
  label,
  className,
  iconClassName = 'text-muted-foreground size-5',
  labelClassName = 'text-muted-foreground mt-1 text-[10px] font-semibold tracking-widest',
}: BookThumbnailProps) {
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    setFailed(false);
  }, [uri]);

  const showImage = Boolean(uri) && !failed;

  return (
    <View
      className={cn(
        'border-border bg-muted items-center justify-center overflow-hidden border',
        className
      )}>
      {showImage ? (
        <Image
          source={{ uri: uri ?? undefined }}
          style={{ width: '100%', height: '100%' }}
          resizeMode="cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <>
          <Icon as={FileText} className={iconClassName} />
          {label ? <Text className={labelClassName}>{label}</Text> : null}
        </>
      )}
    </View>
  );
}
