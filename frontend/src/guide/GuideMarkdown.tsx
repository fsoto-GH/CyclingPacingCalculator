import { Fragment, useMemo, type ReactNode } from "react";
import { parseBlocks, parseInline, type Block, type Inline } from "./markdown";

function renderInline(nodes: Inline[]): ReactNode[] {
  return nodes.map((node, i) => {
    switch (node.kind) {
      case "text":
        return <Fragment key={i}>{node.text}</Fragment>;
      case "bold":
        return <strong key={i}>{renderInline(node.children)}</strong>;
      case "italic":
        return <em key={i}>{renderInline(node.children)}</em>;
      case "code":
        return <code key={i}>{node.text}</code>;
      case "link": {
        const external = /^https?:/.test(node.href);
        return (
          <a
            key={i}
            href={node.href}
            {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
          >
            {renderInline(node.children)}
          </a>
        );
      }
      case "icon":
        return <i key={i} className={node.className} aria-hidden="true" />;
      case "color":
        return (
          <span key={i} style={{ color: node.color }}>
            {node.text}
          </span>
        );
      case "kbd":
        return <kbd key={i}>{node.text}</kbd>;
    }
  });
}

const inline = (text: string) => renderInline(parseInline(text));

function renderBlock(block: Block, key: number): ReactNode {
  switch (block.kind) {
    case "heading":
      return <h4 key={key}>{inline(block.text)}</h4>;
    case "paragraph":
      return <p key={key}>{inline(block.text)}</p>;
    case "code":
      return (
        <pre key={key} className="legend-code">
          <code>{block.text}</code>
        </pre>
      );
    case "list": {
      const items = block.items.map((item, i) => (
        <li key={i}>
          {inline(item.text)}
          {item.children.map(renderBlock)}
        </li>
      ));
      return block.ordered ? <ol key={key}>{items}</ol> : <ul key={key}>{items}</ul>;
    }
    case "table":
      return (
        <div key={key} className="legend-table-wrap">
          <table className="legend-table">
            <thead>
              <tr>
                {block.header.map((cell, i) => (
                  <th key={i}>{inline(cell)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, i) => (
                    <td key={i}>{inline(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

/** Renders a Guide body written in the dialect described in markdown.ts. */
export default function GuideMarkdown({ source }: { source: string }) {
  const blocks = useMemo(() => parseBlocks(source), [source]);
  return <>{blocks.map(renderBlock)}</>;
}
