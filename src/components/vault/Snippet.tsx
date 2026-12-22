/** Search excerpt. The database marks matches with ⟦ ⟧; everything else is plain text. */
export function Snippet({ text }: { text: string }) {
  return text.split(/(⟦[^⟧]*⟧)/).map((part, index) =>
    part.startsWith('⟦')
      ? <mark key={index} className="rounded-[2px] bg-warning-subtle px-0.5 font-medium text-warning-foreground">{part.slice(1, -1)}</mark>
      : part,
  )
}
