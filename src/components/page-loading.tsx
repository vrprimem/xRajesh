/** Shown at once when a page is opened, until its numbers arrive: a tap is always answered straight away. */
export function PageLoading({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-4" role="status">
      <p className="t-headline">{text}</p>
      {[88, 220, 220].map((h, i) => (
        <div key={i} aria-hidden className="sp-card" style={{ height: h, opacity: 0.6 }} />
      ))}
    </div>
  );
}
