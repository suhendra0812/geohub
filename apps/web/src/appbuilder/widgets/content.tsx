// Content widgets: Text (safe Markdown subset), Image, Embed, Button, Divider.
import { Fragment, type ReactNode } from 'react';
import { ExternalLink, ImageOff } from 'lucide-react';
import { collectionBBox, useAppData } from '../data';
import { useAppConfig } from '../controls';
import type { WidgetConfig } from '../types';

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

export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const lines = (text ?? '').replace(/\r/g, '').split('\n');
  let para: string[] = [];
  let list = null as { ordered: boolean; items: string[] } | null;
  const flush = () => {
    if (para.length) blocks.push(<p key={`p${blocks.length}`}>{inline(para.join(' '), `p${blocks.length}`)}</p>);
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

export function TextWidget({ w }: { w: WidgetConfig }) {
  const p = w.props;
  return (
    <div className={`ab-text size-${p.size || 'md'} align-${p.align || 'left'}`}>
      <Markdown text={p.text || ''} />
    </div>
  );
}

export function ImageWidget({ w }: { w: WidgetConfig }) {
  const p = w.props;
  const src = safeUrl(p.url);
  if (!src)
    return (
      <div className="ab-placeholder">
        <ImageOff size={18} strokeWidth={1.5} /> Masukkan URL gambar (https)
      </div>
    );
  const img = <img className="ab-image" src={src} alt={p.alt || ''} style={{ objectFit: p.fit || 'cover' }} loading="lazy" referrerPolicy="no-referrer" />;
  const href = safeUrl(p.link);
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className="ab-image-link">
      {img}
    </a>
  ) : (
    img
  );
}

export function EmbedWidget({ w }: { w: WidgetConfig }) {
  const { design } = useAppData();
  const url = (w.props.url || '').trim();
  if (!/^https:\/\//i.test(url)) return <div className="ab-placeholder">Masukkan URL https yang mengizinkan disematkan (iframe)</div>;
  return (
    <div className="ab-embed">
      <iframe
        src={url}
        title={w.title || 'Embed'}
        sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
        referrerPolicy="no-referrer"
        loading="lazy"
        style={{ pointerEvents: design ? 'none' : undefined }}
      />
    </div>
  );
}

export function ButtonWidget({ w }: { w: WidgetConfig }) {
  const p = w.props;
  const { clearFilters, select, map, datasets, design } = useAppData();
  const app = useAppConfig();
  const run = () => {
    if (design) return;
    if (p.action === 'clear') {
      clearFilters();
      select(null);
    } else if (p.action === 'zoom') {
      const sources = Object.values(app?.widgets ?? {}).find((x) => x.type === 'map')?.props.sources ?? [];
      const all = sources.flatMap((s: { id: string }) => datasets[s.id]?.features ?? []);
      const b = collectionBBox(all);
      if (b) map()?.fitBounds(b);
    }
  };
  const href = p.action === 'url' || !p.action ? safeUrl(p.url) : null;
  const cls = `gh-btn ${p.variant === 'ghost' ? 'ghost' : ''} ${p.full ? 'full' : ''}`;
  return (
    <div className={`ab-button align-${p.align || 'center'}`}>
      {href ? (
        <a className={cls} href={href} target={p.newTab !== false ? '_blank' : undefined} rel="noopener noreferrer" onClick={(e) => design && e.preventDefault()}>
          {p.label || 'Buka'} {p.newTab !== false && <ExternalLink size={14} strokeWidth={1.75} />}
        </a>
      ) : (
        <button className={cls} onClick={run}>
          {p.label || (p.action === 'clear' ? 'Reset filter' : 'Tombol')}
        </button>
      )}
    </div>
  );
}

export function DividerWidget({ w }: { w: WidgetConfig }) {
  return (
    <div className="ab-divider">
      <span />
      {w.props.label && <em>{w.props.label}</em>}
      <span />
    </div>
  );
}
