import type { ReactNode } from 'react';

/**
 * The small part of Markdown the plant care chat's answers use: **bold**,
 * bulleted and numbered lists, and a heading line (shown as bold text). Anything
 * else, HTML included, stays the plain text it is: every piece is a React text
 * node, never markup.
 */
type Block =
  | { kind: 'p'; lines: string[] }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; start: number; items: string[] };

const BULLET = /^\s*[-*+•]\s+(.*)$/;
const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const HEADING = /^\s{0,3}#{1,6}\s+(.+?)\s*#*$/;
/** A last line that is so far only a list or heading marker. */
const LONE_MARKER = /^\s*([-*+•]|\d{1,3}[.)]?|#{1,6})?\s*$/;

function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  // A blank line ends a paragraph, but not a list: answers often put one
  // between two items.
  let afterBlank = true;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (!line.trim()) {
      afterBlank = true;
      continue;
    }
    const last = blocks.at(-1);
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet) {
      if (last?.kind === 'ul') last.items.push(bullet[1]);
      else blocks.push({ kind: 'ul', items: [bullet[1]] });
    } else if (numbered) {
      if (last?.kind === 'ol') last.items.push(numbered[2]);
      else blocks.push({ kind: 'ol', start: Number(numbered[1]), items: [numbered[2]] });
    } else if (last && last.kind !== 'p' && /^\s/.test(line)) {
      // An indented line carries on the item above it.
      last.items[last.items.length - 1] += `\n${line.trim()}`;
    } else {
      const heading = HEADING.exec(line);
      const shown = heading ? `**${heading[1].replaceAll('**', '')}**` : line;
      if (last?.kind === 'p' && !afterBlank) last.lines.push(shown);
      else blocks.push({ kind: 'p', lines: [shown] });
    }
    afterBlank = false;
  }
  return blocks;
}

function withBold(text: string): ReactNode[] {
  // split() with one capture group: every odd part is what was inside ** **.
  return text
    .split(/\*\*([^\s*](?:[^\n]*?[^\s*])?)\*\*/)
    .map((part, i) => (i % 2 === 1 ? <strong key={i}>{part}</strong> : part));
}

/**
 * While an answer streams, its end can be half a marker. Hold back a marker
 * with nothing after it, and close a bold that is still open, so the text never
 * shows asterisks that vanish a moment later.
 */
function settleStreamedEnd(text: string): string {
  const cut = text.lastIndexOf('\n') + 1;
  let line = text.slice(cut);
  if (LONE_MARKER.test(line)) return text.slice(0, cut);
  line = line.replace(/\*+$/, (stars) => {
    const open = line.slice(0, -stars.length).split('**').length % 2 === 0;
    return stars.length >= 2 && open ? '**' : '';
  });
  if (line.split('**').length % 2 === 0) {
    const opened = line.lastIndexOf('**');
    const inside = line.slice(opened + 2).trimEnd();
    line = inside ? `${line.slice(0, opened)}**${inside}**` : line.slice(0, opened);
  }
  return text.slice(0, cut) + line;
}

export function AssistantText({
  text,
  streaming = false,
}: {
  text: string;
  /** The answer is still arriving, so its last line may be incomplete. */
  streaming?: boolean;
}) {
  const blocks = parseBlocks(streaming ? settleStreamedEnd(text) : text);
  return (
    <div className="space-y-2">
      {blocks.map((block, i) => {
        if (block.kind === 'p') return <p key={i}>{withBold(block.lines.join('\n'))}</p>;
        const items = block.items.map((item, j) => <li key={j}>{withBold(item)}</li>);
        return block.kind === 'ul' ? (
          <ul key={i} className="list-disc space-y-1 pl-5">
            {items}
          </ul>
        ) : (
          <ol key={i} start={block.start} className="list-decimal space-y-1 pl-5">
            {items}
          </ol>
        );
      })}
    </div>
  );
}
