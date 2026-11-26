// Safe Markdown subset (no innerHTML): headings, paragraphs, lists, rules,
// **bold**, *italic*, `code` and http(s)/mailto/relative links.
import { Fragment, type ReactNode } from 'react';

/** Only http(s), mailto and same-origin relative links are rendered as links. */
export function safeUrl(u: string | undefined): string | null {
  if (!u) return null;
  const s = u.trim();
  if (/^(https?:|mailto:)/i.test(s) || (s.startsWith('/') && !s.startsWith('//'))) return s;
  return null;
}

// Inline: **bold**, *italic*, `code`, [text](url)
function inline(s: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const k = `${key}-${i++}`;
    if (m[2]) out.push(<strong key={k}>{m[2]}</strong>);
    else if (m[3]) out.push(<em key={k}>{m[3]}</em>);
    else if (m[4]) out.push(<code key={k}>{m[4]}</code>);
    else {
      const href = safeUrl(m[6]);
      out.push(
        href ? (
          <a key={k} href={href} target={href.startsWith('/') ? undefined : '_blank'} rel="noopener noreferrer">
            {m[5]}
          </a>
        ) : (
          m[5]
        ),
      );
    }
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

/** `breaks`: keep single line breaks inside a paragraph (pop-ups, labels). */
export function Markdown({ text, breaks = false }: { text: string; breaks?: boolean }) {
  const blocks: ReactNode[] = [];
  const lines = (text ?? '').replace(/\r/g, '').split('\n');
  let para: string[] = [];
  let list = null as { ordered: boolean; items: string[] } | null;
  const flush = () => {
    if (para.length) {
      const k = `p${blocks.length}`;
      blocks.push(
        <p key={k}>
          {breaks
            ? para.map((l, i) => (
                <Fragment key={i}>
                  {i > 0 && <br />}
                  {inline(l, `${k}-${i}`)}
                </Fragment>
              ))
            : inline(para.join(' '), k)}
        </p>,
      );
    }
    para = [];
    if (list) {
      const L = list.ordered ? 'ol' : 'ul';
      const k = `l${blocks.length}`;
      blocks.push(
        <L key={k}>
          {list.items.map((it, i) => (
            <li key={i}>{inline(it, `${k}-${i}`)}</li>
          ))}
        </L>,
      );
    }
    list = null;
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    const ul = /^\s*[-*]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (!line.trim()) flush();
    else if (h) {
      flush();
      const H = (`h${h[1].length + 1}`) as 'h2' | 'h3' | 'h4' | 'h5';
      blocks.push(<H key={`h${blocks.length}`}>{inline(h[2], `h${blocks.length}`)}</H>);
    } else if (/^---+$/.test(line)) {
      flush();
      blocks.push(<hr key={`r${blocks.length}`} />);
    } else if (ul || ol) {
      if (para.length) {
        const keep = list;
        list = null;
        flush();
        list = keep;
      }
      const ordered = !!ol;
      if (!list || list.ordered !== ordered) {
        flush();
        list = { ordered, items: [] };
      }
      list.items.push((ul ?? ol)![1]);
    } else {
      if (list) flush();
      para.push(line.trim());
    }
  }
  flush();
  return <Fragment>{blocks}</Fragment>;
}
