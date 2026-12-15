// Change only the digits that received a new reading. No synthetic values.
export function Rolling({ text }: { text: string }) {
  return (
    <b className="rolling">
      {Array.from(text, (ch, i) => (
        <i key={text.length - i + '-' + ch}>{ch}</i>
      ))}
    </b>
  )
}
