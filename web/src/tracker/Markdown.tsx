import type { ReactNode } from "react";

// Read-only Markdown renderer for mirrored GitHub issues (#441, #314).
// Never uses dangerouslySetInnerHTML; raw HTML renders as plain text and links allow only http/https.

const UNORDERED_RE = /^\s*[-*+]\s+(.*)$/;
const ORDERED_RE = /^\s*(\d+)\.\s+(.*)$/;
const TASK_RE = /^\[([ xX])\]\s+(.*)$/;
const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*$/;
const FENCE_RE = /^(`{3,}|~{3,})/;
const HR_RE = /^\s*(?:---+|\*\*\*+|___+)\s*$/;

export function safeHref(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

function isBlockStart(line: string): boolean {
  return (
    line.trim() === "" ||
    FENCE_RE.test(line) ||
    HEADING_RE.test(line) ||
    HR_RE.test(line) ||
    line.trimStart().startsWith(">") ||
    UNORDERED_RE.test(line) ||
    ORDERED_RE.test(line)
  );
}

function splitTrailingUrlPunct(raw: string): [string, string] {
  let end = raw.length;
  while (end > 0) {
    const ch = raw[end - 1];
    if (".,;:!?".includes(ch)) {
      end--;
      continue;
    }
    if (ch === ")") {
      const slice = raw.slice(0, end);
      const opens = (slice.match(/\(/g) ?? []).length;
      const closes = (slice.match(/\)/g) ?? []).length;
      if (closes > opens) {
        end--;
        continue;
      }
    }
    break;
  }
  return [raw.slice(0, end), raw.slice(end)];
}

function renderInline(text: string, allowLinks = true): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0;
  let k = 0;
  let buf = "";

  const flush = () => {
    if (buf) {
      out.push(buf);
      buf = "";
    }
  };

  while (i < text.length) {
    const ch = text[i];

    // Inline code span.
    if (ch === "`") {
      const close = text.indexOf("`", i + 1);
      if (close > i + 1) {
        flush();
        out.push(
          <code key={k++} className="tideline-mono rounded-sm bg-tideline-fog px-1 py-0.5 font-mono text-[0.85em] text-tideline-abyss wrap-break-word">
            {text.slice(i + 1, close)}
          </code>,
        );
        i = close + 1;
        continue;
      }
    }

    // Markdown link [label](url).
    if (ch === "[") {
      const closeBracket = text.indexOf("]", i + 1);
      if (closeBracket > i + 1 && text[closeBracket + 1] === "(") {
        const closeParen = text.indexOf(")", closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const label = text.slice(i + 1, closeBracket);
          const rawUrl = text.slice(closeBracket + 2, closeParen);
          const href = allowLinks ? safeHref(rawUrl) : null;
          flush();
          if (href) {
            out.push(
              <a key={k++} href={href} target="_blank" rel="noreferrer" className="font-medium text-tideline-abyss underline decoration-tideline-line underline-offset-2 hover:text-tideline-magenta wrap-break-word">
                {renderInline(label, false)}
              </a>,
            );
          } else {
            out.push(...renderInline(label, false));
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Bare http/https autolink.
    if (
      allowLinks &&
      (text.startsWith("https://", i) || text.startsWith("http://", i)) &&
      (i === 0 || /[\s(]/.test(text[i - 1]))
    ) {
      let end = i;
      while (end < text.length && !/[\s<>]/.test(text[end])) {
        end++;
      }
      const [candidate, trailing] = splitTrailingUrlPunct(text.slice(i, end));
      const href = safeHref(candidate);
      if (href) {
        flush();
        out.push(
          <a key={k++} href={href} target="_blank" rel="noreferrer" className="text-tideline-abyss underline decoration-tideline-line underline-offset-2 hover:text-tideline-magenta break-all">
            {candidate}
          </a>,
        );
        buf += trailing;
        i = end;
        continue;
      }
    }

    // Bold **...**.
    if (text.startsWith("**", i)) {
      const close = text.indexOf("**", i + 2);
      if (close > i + 2) {
        flush();
        out.push(
          <strong key={k++} className="font-semibold text-tideline-abyss">
            {renderInline(text.slice(i + 2, close), allowLinks)}
          </strong>,
        );
        i = close + 2;
        continue;
      }
    }

    // Strikethrough ~~...~~.
    if (text.startsWith("~~", i)) {
      const close = text.indexOf("~~", i + 2);
      if (close > i + 2) {
        flush();
        out.push(
          <del key={k++} className="text-tideline-muted">
            {renderInline(text.slice(i + 2, close), allowLinks)}
          </del>,
        );
        i = close + 2;
        continue;
      }
    }

    // Italic *...*.
    if (ch === "*" && text[i + 1] !== "*") {
      const close = text.indexOf("*", i + 1);
      if (close > i + 1) {
        flush();
        out.push(<em key={k++}>{renderInline(text.slice(i + 1, close), allowLinks)}</em>);
        i = close + 1;
        continue;
      }
    }

    buf += ch;
    i++;
  }

  flush();
  return out;
}

function renderHeading(level: number, content: string, key: number): ReactNode {
  const inline = renderInline(content);
  if (level <= 2) {
    return <h3 key={key} className="pt-2 text-base font-semibold text-tideline-abyss first:pt-0">{inline}</h3>;
  }
  if (level === 3) {
    return <h4 key={key} className="pt-1 text-sm font-semibold text-tideline-abyss first:pt-0">{inline}</h4>;
  }
  return <h5 key={key} className="pt-1 text-xs font-semibold uppercase tracking-wide text-tideline-slate first:pt-0">{inline}</h5>;
}

function renderBlocks(text: string, depth = 0): ReactNode[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let k = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") {
      i++;
      continue;
    }

    const fenceMatch = line.match(FENCE_RE);
    if (fenceMatch) {
      const fence = fenceMatch[1];
      const fenceChar = fence[0];
      const codeLines: string[] = [];
      i++;
      while (i < lines.length) {
        const trimmed = lines[i].trim();
        if (trimmed.startsWith(fenceChar.repeat(fence.length)) && trimmed === fenceChar.repeat(trimmed.length)) {
          i++;
          break;
        }
        codeLines.push(lines[i]);
        i++;
      }
      blocks.push(
        <pre key={k++} className="tideline-mono max-w-full overflow-x-auto rounded-lg border border-tideline-line bg-tideline-fog/70 p-3 font-mono text-xs text-tideline-abyss">
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    const headingMatch = line.match(HEADING_RE);
    if (headingMatch) {
      blocks.push(renderHeading(headingMatch[1].length, headingMatch[2], k++));
      i++;
      continue;
    }

    if (HR_RE.test(line)) {
      blocks.push(<hr key={k++} className="my-3 border-tideline-line" />);
      i++;
      continue;
    }

    if (line.trimStart().startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trimStart().startsWith(">")) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      blocks.push(
        <blockquote key={k++} className="space-y-2 border-l-2 border-tideline-line pl-3 text-tideline-slate">
          {depth < 3 ? renderBlocks(quoteLines.join("\n"), depth + 1) : <p className="wrap-break-word">{renderInline(quoteLines.join(" "))}</p>}
        </blockquote>,
      );
      continue;
    }

    if (UNORDERED_RE.test(line)) {
      const items: { content: string; task?: boolean }[] = [];
      while (i < lines.length) {
        const m = lines[i].match(UNORDERED_RE);
        if (!m) break;
        const task = m[1].match(TASK_RE);
        if (task) {
          items.push({ content: task[2], task: task[1].toLowerCase() === "x" });
        } else {
          items.push({ content: m[1] });
        }
        i++;
      }
      const hasTasks = items.some((it) => it.task !== undefined);
      blocks.push(
        <ul key={k++} className={hasTasks ? "space-y-1.5 pl-0" : "list-disc space-y-1 pl-5"}>
          {items.map((it, idx) =>
            it.task !== undefined ? (
              <li key={idx} className="flex list-none items-start gap-2">
                <input
                  type="checkbox"
                  checked={it.task}
                  readOnly
                  disabled
                  aria-label={it.task ? "Completed task" : "Incomplete task"}
                  className="mt-1 h-3.5 w-3.5 shrink-0 rounded-sm border-tideline-line accent-tideline-abyss"
                />
                <span className="min-w-0 flex-1 wrap-break-word">{renderInline(it.content)}</span>
              </li>
            ) : (
              <li key={idx} className={hasTasks ? "ml-5 list-disc wrap-break-word" : "wrap-break-word"}>
                {renderInline(it.content)}
              </li>
            ),
          )}
        </ul>,
      );
      continue;
    }

    if (ORDERED_RE.test(line)) {
      const items: { num: number; content: string }[] = [];
      while (i < lines.length) {
        const m = lines[i].match(ORDERED_RE);
        if (!m) break;
        items.push({ num: Number(m[1]), content: m[2] });
        i++;
      }
      const firstNum = items[0].num;
      blocks.push(
        <ol key={k++} start={firstNum !== 1 ? firstNum : undefined} className="list-decimal space-y-1 pl-5">
          {items.map((it, idx) => (
            <li key={idx} className="wrap-break-word">{renderInline(it.content)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    const paraLines: string[] = [line];
    i++;
    while (i < lines.length && !isBlockStart(lines[i])) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={k++} className="whitespace-pre-line wrap-break-word">
        {paraLines.map((pLine, idx) => (
          <span key={idx}>
            {idx > 0 ? "\n" : null}
            {renderInline(pLine)}
          </span>
        ))}
      </p>,
    );
  }

  return blocks;
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="min-w-0 space-y-3 text-sm leading-relaxed text-tideline-slate wrap-break-word">
      {renderBlocks(text)}
    </div>
  );
}
