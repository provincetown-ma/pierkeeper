// Paragraphs shows plain message text: a blank line starts a new paragraph, a single line
// break stays a line break. Mirrors messaging.Paragraphs on the server (the email).
export function Paragraphs({ text }: { text: string }) {
  const paras = text.replace(/\r\n/g, "\n").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return (
    <div className="space-y-3 text-slate-800">
      {paras.map((p, i) => (
        <p key={i} className="whitespace-pre-line">{p}</p>
      ))}
    </div>
  );
}
