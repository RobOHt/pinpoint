// A small Markdown renderer for the Skill page. It builds React elements directly (no HTML strings), so
// nothing in the rendered text can inject markup. Covers what SKILL.md files and agent transcripts use:
// front matter, headings, paragraphs, lists, block quotes, fenced code, tables, rules and inline marks.
import { Fragment, type ReactNode } from "react";

type Block =
  | { kind: "front"; pairs: Array<[string, string]> }
  | { kind: "heading"; level: number; text: string }
  | { kind: "para"; text: string }
  | { kind: "code"; lang: string; text: string }
  | { kind: "quote"; blocks: Block[] }
  | { kind: "list"; ordered: boolean; start: number; items: Block[][] }
  | { kind: "table"; head: string[]; align: Array<"left" | "right" | "center" | null>; rows: string[][] }
  | { kind: "rule" };

const FENCE = /^(\s*)(`{3,}|~{3,})\s*([\w+-]*)\s*$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const BULLET = /^(\s*)([-*+])\s+(.*)$/;
const ORDERED = /^(\s*)(\d{1,9})[.)]\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

/** The key and value pairs of simple YAML front matter: plain or quoted values, folded or literal blocks. */
function frontPairs(lines: string[]): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  let block: ">" | "|" | null = null;
  for (const l of lines) {
    const m = /^([\w-]+):\s*(.*)$/.exec(l);
    if (m) {
      const raw = m[2].trim();
      block = /^[>|][+-]?$/.test(raw) ? (raw[0] as ">" | "|") : null;
      pairs.push([m[1], block ? "" : raw.replace(/^(["'])(.*)\1$/, "$2")]);
    } else if (pairs.length && l.trim()) {
      const last = pairs[pairs.length - 1];
      last[1] = last[1] ? `${last[1]}${block === "|" ? "\n" : " "}${l.trim()}` : l.trim();
    }
  }
  return pairs;
}

/** Split YAML front matter (between "---" lines at the very start) from the Markdown body. */
export function splitFrontMatter(src: string): { meta: Record<string, string>; body: string } {
  const text = src.replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  if (lines[0]?.trim() !== "---") return { meta: {}, body: text };
  const end = lines.findIndex((l, k) => k > 0 && l.trim() === "---");
  if (end <= 0) return { meta: {}, body: text };
  return {
    meta: Object.fromEntries(frontPairs(lines.slice(1, end))),
    body: lines
      .slice(end + 1)
      .join("\n")
      .replace(/^\n+/, ""),
  };
}

export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  // YAML front matter at the very start
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((l, k) => k > 0 && l.trim() === "---");
    if (end > 0) {
      blocks.push({ kind: "front", pairs: frontPairs(lines.slice(1, end)) });
      i = end + 1;
    }
  }

  const isBlockStart = (l: string) =>
    FENCE.test(l) || HEADING.test(l) || RULE.test(l) || BULLET.test(l) || ORDERED.test(l) || /^\s*>/.test(l);

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[2];
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(marker)) body.push(lines[i++]);
      i++;
      blocks.push({ kind: "code", lang: fence[3], text: body.join("\n") });
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      blocks.push({ kind: "heading", level: h[1].length, text: h[2] });
      i++;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ kind: "rule" });
      i++;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ""));
      blocks.push({ kind: "quote", blocks: parseMarkdown(body.join("\n")) });
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]) && lines[i + 1].includes("-")) {
      const head = splitRow(line);
      const align = splitRow(lines[i + 1]).map((c) =>
        c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : null,
      );
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) rows.push(splitRow(lines[i++]));
      blocks.push({ kind: "table", head, align, rows });
      continue;
    }
    const bullet = BULLET.exec(line);
    const ordered = ORDERED.exec(line);
    if (bullet || ordered) {
      const isOrdered = !!ordered && !bullet;
      const baseIndent = (bullet ?? ordered)![1].length;
      const items: string[][] = [];
      while (i < lines.length) {
        const l = lines[i];
        const b = BULLET.exec(l);
        const o = ORDERED.exec(l);
        const m = isOrdered ? o : b;
        if (m && m[1].length <= baseIndent + 1) {
          items.push([m[3]]);
          i++;
          continue;
        }
        if (!l.trim()) {
          // a blank line ends the list unless the next line continues it with indentation
          const next = lines[i + 1];
          if (next !== undefined && /^\s{2,}\S/.test(next) && items.length) {
            items[items.length - 1].push("");
            i++;
            continue;
          }
          break;
        }
        if (/^\s+\S/.test(l) && items.length) {
          items[items.length - 1].push(l.replace(new RegExp(`^\\s{0,${baseIndent + 4}}`), ""));
          i++;
          continue;
        }
        if (isBlockStart(l)) break;
        if (items.length) {
          items[items.length - 1].push(l.trim());
          i++;
          continue;
        }
        break;
      }
      blocks.push({
        kind: "list",
        ordered: isOrdered,
        start: isOrdered && ordered ? parseInt(ordered[2], 10) : 1,
        items: items.map((it) => parseMarkdown(it.join("\n"))),
      });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) {
      if (lines[i].includes("|") && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]) && para.length === 0) break;
      para.push(lines[i++].trim());
    }
    if (para.length) blocks.push({ kind: "para", text: para.join("\n") });
    else i++;
  }
  return blocks;
}

const SAFE_URL = /^(https?:\/\/|mailto:|#)/i;

export function renderInline(text: string, keyBase = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text;
  let k = 0;
  const key = () => `${keyBase}-${k++}`;
  const patterns: Array<[RegExp, (m: RegExpExecArray) => ReactNode]> = [
    [/^`([^`]+)`/, (m) => <code key={key()}>{m[1]}</code>],
    [/^\*\*([^*]+(?:\*(?!\*)[^*]*)*)\*\*/, (m) => <strong key={key()}>{renderInline(m[1], key())}</strong>],
    [/^__([^_]+)__/, (m) => <strong key={key()}>{renderInline(m[1], key())}</strong>],
    [/^\*([^*\s][^*]*?)\*/, (m) => <em key={key()}>{renderInline(m[1], key())}</em>],
    [/^_([^_\s][^_]*?)_(?![A-Za-z0-9])/, (m) => <em key={key()}>{renderInline(m[1], key())}</em>],
    [
      /^\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/,
      (m) =>
        SAFE_URL.test(m[2]) ? (
          <a key={key()} href={m[2]} {...(/^https?:/i.test(m[2]) ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
            {renderInline(m[1], key())}
          </a>
        ) : (
          <Fragment key={key()}>{m[1]}</Fragment>
        ),
    ],
    [
      /^<(https?:\/\/[^>\s]+)>/,
      (m) => (
        <a key={key()} href={m[1]} target="_blank" rel="noopener noreferrer">
          {m[1]}
        </a>
      ),
    ],
  ];
  let plain = "";
  const flush = () => {
    if (plain) {
      const parts = plain.split("\n");
      parts.forEach((p, idx) => {
        if (idx > 0) out.push(<br key={key()} />);
        if (p) out.push(p);
      });
      plain = "";
    }
  };
  while (rest.length) {
    let matched = false;
    if ("`*_[<".includes(rest[0]) && !(rest[0] === "_" && /[A-Za-z0-9]$/.test(plain))) {
      for (const [re, make] of patterns) {
        const m = re.exec(rest);
        if (m) {
          flush();
          out.push(make(m));
          rest = rest.slice(m[0].length);
          matched = true;
          break;
        }
      }
    }
    if (!matched) {
      if (rest[0] === "\\" && rest.length > 1 && /[\\`*_[\]<>#|]/.test(rest[1])) {
        plain += rest[1];
        rest = rest.slice(2);
      } else {
        plain += rest[0];
        rest = rest.slice(1);
      }
    }
  }
  flush();
  return out;
}

/** A short cell without spaces, such as "S-2" or "Definite", stays on one line. */
function keepWhole(cell: string): boolean {
  const t = cell.trim();
  return t.length > 0 && t.length <= 24 && !/\s/.test(t);
}

function renderBlocks(blocks: Block[], keyBase: string, headingOffset: number): ReactNode[] {
  return blocks.map((b, idx) => {
    const key = `${keyBase}.${idx}`;
    switch (b.kind) {
      case "front":
        return (
          <dl key={key} className="md-front">
            {b.pairs.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        );
      case "heading": {
        const level = Math.min(6, b.level + headingOffset);
        const Tag = `h${level}` as "h2";
        return <Tag key={key}>{renderInline(b.text, key)}</Tag>;
      }
      case "para":
        return <p key={key}>{renderInline(b.text, key)}</p>;
      case "code":
        return (
          <pre key={key} className="md-code" data-lang={b.lang || undefined}>
            <code>{b.text}</code>
          </pre>
        );
      case "quote":
        return <blockquote key={key}>{renderBlocks(b.blocks, key, headingOffset)}</blockquote>;
      case "list": {
        const items = b.items.map((it, j) => {
          const only = it.length === 1 && it[0].kind === "para" ? it[0] : null;
          return <li key={`${key}.${j}`}>{only ? renderInline(only.text, `${key}.${j}`) : renderBlocks(it, `${key}.${j}`, headingOffset)}</li>;
        });
        return b.ordered ? (
          <ol key={key} start={b.start !== 1 ? b.start : undefined}>
            {items}
          </ol>
        ) : (
          <ul key={key}>{items}</ul>
        );
      }
      case "table":
        return (
          <div key={key} className="table-scroll" tabIndex={0} role="region" aria-label="Table">
            <table className="md-table">
              <thead>
                <tr>
                  {b.head.map((h, j) => (
                    <th key={j} scope="col" style={b.align[j] ? { textAlign: b.align[j]! } : undefined}>
                      {renderInline(h, `${key}.h${j}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((r, j) => (
                  <tr key={j}>
                    {b.head.map((_, c) => (
                      <td
                        key={c}
                        className={keepWhole(r[c] ?? "") ? "keep" : undefined}
                        style={b.align[c] ? { textAlign: b.align[c]! } : undefined}
                      >
                        {renderInline(r[c] ?? "", `${key}.${j}.${c}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      case "rule":
        return <hr key={key} />;
      default:
        return null;
    }
  });
}

export function Markdown({ source, headingOffset = 1 }: { source: string; headingOffset?: number }) {
  return <div className="md">{renderBlocks(parseMarkdown(source), "md", headingOffset)}</div>;
}
