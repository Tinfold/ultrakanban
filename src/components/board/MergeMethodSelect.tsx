import type { ComponentProps } from 'react'
import type { MergeMethod } from '@shared/domain'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { MERGE_METHOD_LABELS } from '@/lib/pull-request'

interface MergeMethodSelectProps extends Omit<ComponentProps<typeof SelectTrigger>, 'value' | 'onChange'> {
  value: MergeMethod | undefined
  onChange: (method: MergeMethod) => void
  /** The methods to choose from. */
  methods: readonly MergeMethod[]
}

/** Chooses how pull requests are merged; the other props go to its trigger. */
export function MergeMethodSelect({ value, onChange, methods, ...trigger }: MergeMethodSelectProps) {
  return (
    <Select value={value} onValueChange={(next) => onChange(next as MergeMethod)}>
      <SelectTrigger aria-label="Merge method" {...trigger}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {methods.map((option) => (
          <SelectItem key={option} value={option}>
            {MERGE_METHOD_LABELS[option]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
