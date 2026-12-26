import type { ReactNode } from 'react'

/**
 * Moves what is anchored to the stage's top or bottom (a caption) down or up by `y` stage px: the end card stacks
 * captions in the middle of the stage, where `Caption` doesn't go by itself.
 */
export function Shift({ y, children }: { y: number; children: ReactNode }) {
  return <div style={{ position: 'absolute', inset: 0, transform: `translateY(${y}px)` }}>{children}</div>
}
