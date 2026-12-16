/** Tool descriptions often use line breaks and indented lists, so keep their whitespace. */
export function ToolDescription({ text }: { text: string }) {
  return <p className="whitespace-pre-wrap break-words text-xs text-muted-foreground">{text}</p>;
}
