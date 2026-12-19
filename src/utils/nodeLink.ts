export const MAX_NODE_URL_LENGTH = 2048;

// Matches standard DOI identifiers like 10.1038/s41586-020-2649-2 (case-insensitive prefix)
const BARE_DOI_PATTERN = /^10\.\d{4,9}\/[^\s<>"]+$/;
const DOI_PREFIX_PATTERN = /^doi:\s*(10\.\d{4,9}\/[^\s<>"]+)$/i;
const DOI_HOST_PATTERN = /^(?:https?:\/\/)?(?:dx\.)?doi\.org\/(10\.\d{4,9}\/[^\s<>"]+)$/i;
// Matches explicit URI schemes like http:, https:, javascript:, data:, mailto:, etc.
const SCHEME_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
// Matches schemeless web hosts such as www.abc.com or example.org/path
const BARE_HOST_PATTERN =
  /^(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}(?::\d{1,5})?(?:[/?#][^\s]*)?$/;

function stripControlChars(input: string): string {
  return input.replace(/[\u0000-\u001f\u007f\u200b-\u200d\ufeff]/g, '').trim();
}

/**
 * Normalizes and strictly validates a user-supplied or imported URL / DOI.
 * - Accepts http:// and https:// URLs
 * - Converts DOIs (`10.xxxx/...`, `doi:10.xxxx/...`, `doi.org/10.xxxx/...`) to `https://doi.org/...`
 * - Prepends `https://` to schemeless web hosts like `www.abc.com`
 * - Strictly rejects unsafe schemes (`javascript:`, `data:`, `vbscript:`, `file:`, etc.)
 */
export function normalizeNodeLink(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const cleaned = stripControlChars(String(raw));
  if (!cleaned || cleaned.length > MAX_NODE_URL_LENGTH) return null;

  let candidate: string;

  const doiPrefixMatch = cleaned.match(DOI_PREFIX_PATTERN);
  if (doiPrefixMatch) {
    candidate = `https://doi.org/${doiPrefixMatch[1]}`;
  } else if (BARE_DOI_PATTERN.test(cleaned)) {
    candidate = `https://doi.org/${cleaned}`;
  } else {
    const doiHostMatch = cleaned.match(DOI_HOST_PATTERN);
    if (doiHostMatch) {
      candidate = `https://doi.org/${doiHostMatch[1]}`;
    } else if (SCHEME_PATTERN.test(cleaned)) {
      candidate = cleaned;
    } else if (BARE_HOST_PATTERN.test(cleaned)) {
      candidate = `https://${cleaned}`;
    } else {
      return null;
    }
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (!parsed.hostname) {
      return null;
    }
    const href = parsed.href;
    if (href.length > MAX_NODE_URL_LENGTH) return null;
    return href;
  } catch {
    return null;
  }
}

export function isSafeHttpUrl(url: string | undefined | null): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function isDoiUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return (
      (parsed.hostname === 'doi.org' || parsed.hostname === 'dx.doi.org') &&
      /^\/10\.\d{4,9}\/.+/.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

/**
 * Formats a node label + validated URL as standard Markdown link syntax: `[label](url)`.
 */
export function formatMarkdownNodeLink(label: string, url: string | undefined): string {
  const safeUrl = normalizeNodeLink(url);
  if (!safeUrl) return label;
  const escapedLabel = label
    .replace(/\\/g, '\\\\')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
  const safeHref = safeUrl
    .replace(/\s/g, '%20')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29');
  return `[${escapedLabel}](${safeHref})`;
}

/**
 * Parses a full-line Markdown link `[label](url)` (with optional `"title"`, escaped brackets,
 * and balanced parentheses inside the URL) or angle-bracket autolink `<https://...>`.
 * Returns `{ text, url }` where `url` is strictly validated via `normalizeNodeLink`.
 */
export function extractMarkdownNodeLink(raw: string): { text: string; url?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { text: '' };

  // Angle-bracket autolink: <https://example.com>
  if (trimmed.startsWith('<') && trimmed.endsWith('>') && trimmed.length > 2) {
    const inner = trimmed.slice(1, -1).trim();
    const safe = normalizeNodeLink(inner);
    if (safe) {
      return { text: inner, url: safe };
    }
  }

  // Standard Markdown link: [label](target) or [label](<target>) or [label](target "title")
  if (trimmed.startsWith('[')) {
    // Find matching unescaped closing `]`
    let labelEnd = -1;
    for (let i = 1; i < trimmed.length; i++) {
      if (trimmed[i] === '\\' && i + 1 < trimmed.length) {
        i += 1;
        continue;
      }
      if (trimmed[i] === ']') {
        labelEnd = i;
        break;
      }
    }

    if (labelEnd > 1 && trimmed[labelEnd + 1] === '(' && trimmed.endsWith(')')) {
      const rawLabel = trimmed
        .slice(1, labelEnd)
        .replace(/\\([\\[\]()])/g, '$1')
        .trim();
      const rawDestination = trimmed.slice(labelEnd + 2, -1).trim();

      if (rawLabel && rawDestination) {
        // Verify that the opening `(` after `]` only closes at the very end of the string
        let parenDepth = 0;
        let closedEarly = false;
        let inQuotes: '"' | "'" | null = null;
        for (let i = 0; i < rawDestination.length; i++) {
          const ch = rawDestination[i];
          if (ch === '\\' && i + 1 < rawDestination.length) {
            i += 1;
            continue;
          }
          if (inQuotes) {
            if (ch === inQuotes) inQuotes = null;
            continue;
          }
          if (ch === '"' || ch === "'") {
            inQuotes = ch;
            continue;
          }
          if (ch === '(') {
            parenDepth += 1;
          } else if (ch === ')') {
            parenDepth -= 1;
            if (parenDepth < 0) {
              closedEarly = true;
              break;
            }
          }
        }

        if (!closedEarly && parenDepth === 0) {
          // Extract target before optional Markdown title ("..." or '...')
          let target = rawDestination;
          if (target.startsWith('<')) {
            const closeAngle = target.indexOf('>');
            if (closeAngle > 1) {
              target = target.slice(1, closeAngle).trim();
            }
          } else {
            const titleSepMatch = target.match(/^(\S+)\s+(?:"[^"]*"|'[^']*')\s*$/);
            if (titleSepMatch) {
              target = titleSepMatch[1];
            }
          }

          if (!/\s/.test(target)) {
            const safeUrl = normalizeNodeLink(target);
            if (safeUrl) {
              return { text: rawLabel, url: safeUrl };
            }
            // Unsafe or invalid link scheme: keep only the plain label text, never store unsafe URL
            return { text: rawLabel };
          }
        }
      }
    }
  }

  return { text: trimmed };
}
