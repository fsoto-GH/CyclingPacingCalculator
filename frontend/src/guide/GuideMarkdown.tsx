import { Fragment, useMemo, type ReactNode } from "react";
import { parseBlocks, parseInline, type Block, type Inline } from "./markdown";

/** Links an untrusted source may produce: web pages and Guide sections. */
const SAFE_EXTERNAL = /^https?:\/\//i;
const SAFE_GUIDE = /^#guide(\/[\w-]+)?$/;

function renderInline(nodes: Inline[], untrusted: boolean): ReactNode[] {
  return nodes.map((node, i) => {
    switch (node.kind) {
      case "text":
        return <Fragment key={i}>{node.text}</Fragment>;
      case "bold":
        return (
          <strong key={i}>{renderInline(node.children, untrusted)}</strong>
        );
      case "italic":
        return <em key={i}>{renderInline(node.children, untrusted)}</em>;
      case "code":
        return <code key={i}>{node.text}</code>;
      case "link": {
        const external = untrusted
          ? SAFE_EXTERNAL.test(node.href)
          : /^https?:/.test(node.href);
        // Untrusted text keeps any other link (javascript:, data:, relative…) as plain text.
        if (untrusted && !external && !SAFE_GUIDE.test(node.href)) {
          return (
            <Fragment key={i}>
              {renderInline(node.children, untrusted)}
            </Fragment>
          );
        }
        return (
          <a
            key={i}
            href={node.href}
            {...(external
              ? { target: "_blank", rel: "noopener noreferrer" }
              : {})}
          >
            {renderInline(node.children, untrusted)}
          </a>
        );
      }
      case "icon":
        return untrusted ? null : (
          <i key={i} className={node.className} aria-hidden="true" />
        );
      case "color":
        return untrusted ? (
          <Fragment key={i}>{node.text}</Fragment>
        ) : (
          <span key={i} style={{ color: node.color }}>
            {node.text}
          </span>
        );
      case "kbd":
        return <kbd key={i}>{node.text}</kbd>;
    }
  });
}

function renderBlock(block: Block, key: number, untrusted: boolean): ReactNode {
  const inline = (text: string) => renderInline(parseInline(text), untrusted);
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
          {item.children.map((child, k) => renderBlock(child, k, untrusted))}
        </li>
      ));
      return block.ordered ? (
        <ol key={key} start={block.start}>
          {items}
        </ol>
      ) : (
        <ul key={key}>{items}</ul>
      );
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

/**
 * Renders a Guide body written in the dialect described in markdown.ts.
 *
 * With `untrusted` (model output), only http(s) and #guide/<id> links stay
 * links, {{icon}} tokens are dropped and {{color}} text is shown plain.
 */
export default function GuideMarkdown({
  source,
  untrusted = false,
}: {
  source: string;
  untrusted?: boolean;
}) {
  const blocks = useMemo(() => parseBlocks(source), [source]);
  return <>{blocks.map((block, i) => renderBlock(block, i, untrusted))}</>;
}
