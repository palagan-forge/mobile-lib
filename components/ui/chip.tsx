import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import { Pressable } from 'react-native';

type ChipProps = React.ComponentProps<typeof Pressable> & {
  label: string;
  selected?: boolean;
};

function Chip({ label, selected = false, className, ...props }: ChipProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      className={cn(
        'h-8 flex-row items-center justify-center rounded-full border px-3 active:opacity-70',
        selected ? 'border-primary bg-primary' : 'border-border bg-background',
        className
      )}
      {...props}>
      <Text
        className={cn(
          'text-xs font-medium',
          selected ? 'text-primary-foreground' : 'text-muted-foreground'
        )}>
        {label}
      </Text>
    </Pressable>
  );
}

export { Chip };
