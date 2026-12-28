// A model's words inside one line: its bold, its code and its links as typed parts, never markup, and the element that draws
// them. Lysica's replies, a worker's last answer and her chat elements are all set from these. A link says the host it goes to
// unless its own words are that address (host.tsx).
import { Fragment } from 'react';
import { Host, saysHost } from './host.tsx';

/** `v` is what is read, without a mark; `in` is what stands inside bold or leaning words, where that is more than words. */
export type Inline = { t: 'text' | 'code'; v: string } | { t: 'b' | 'i'; v: string; in?: Inline[] } | { t: 'link'; v: string; href: string };

/** An address she wrote as it is, without the marks of the sentence around it: a full stop, a bracket it did not open. */
function bareLink(found: string): string {
  let end = found.length, unopened = found.split(')').length - found.split('(').length;
  for (; end > 0; end--) {
    const last = found[end - 1];
    if (last === ')' && unopened > 0) unopened--; else if (!".,;:!?'*_…".includes(last)) break;
  }
  return found.slice(0, end);
}

/** Bold or leaning words with what stands in them: code, a link. A mark holds none of its own kind, so this ends. */
function around(t: 'b' | 'i', text: string): Inline {
  const parts = inline(text);
  return parts.every((p) => p.t === 'text') ? { t, v: text } : { t, v: parts.map((p) => p.v).join(''), in: parts };
}

/** A mark stands around words: the _ in my_config_file.ts or in an address, and the * in 2*3*4 or *.ts, are none. */
export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|((?<![\p{L}\p{N}*/])\*[^*\s](?:[^*]*[^*\s])?\*(?![\p{L}\p{N}*/])|(?<![\p{L}\p{N}_/])_[^_\s](?:[^_]*[^_\s])?_(?![\p{L}\p{N}_/]))|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>«»"`|]+)/gu;
  let at = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) out.push({ t: 'text', v: text.slice(at, m.index) });
    if (m[1]) out.push({ t: 'code', v: m[1].slice(1, -1) });
    else if (m[2]) out.push(around('b', m[2].slice(2, -2)));
    else if (m[3]) out.push(around('i', m[3].slice(1, -1)));
    else if (m[4]) out.push({ t: 'link', v: m[4], href: m[5] });
    else {
      const url = bareLink(m[6]);
      out.push({ t: 'link', v: url, href: url });
      at = re.lastIndex = m.index + url.length;
      continue;
    }
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ t: 'text', v: text.slice(at) });
  return out;
}

/** The parts as elements of ours: a link opens in a tab of its own and says its host. */
export function Inl({ parts }: { parts: Inline[] }) {
  return <>{parts.map((p, i) => {
    if (p.t === 'b') return <b key={i}>{p.in ? <Inl parts={p.in} /> : p.v}</b>;
    if (p.t === 'i') return <em key={i}>{p.in ? <Inl parts={p.in} /> : p.v}</em>;
    if (p.t === 'code') return <code key={i}>{p.v}</code>;
    if (p.t === 'link') return <a key={i} href={p.href} target="_blank" rel="noopener noreferrer">{p.v}{!saysHost(p.v, p.href) && <Host href={p.href} />}</a>;
    return <Fragment key={i}>{p.v}</Fragment>;
  })}</>;
}
