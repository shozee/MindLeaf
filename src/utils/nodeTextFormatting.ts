import { MAX_NODE_TEXT_LENGTH } from '../types/mindmap';

export interface EmphasisSegment {
  text: string;
  emphasized: boolean;
}

// Matches inline Markdown emphasis within a single line:
//   ***word***, **word**, ==word==, or *word*
// Requires non-whitespace immediately inside the delimiters so expressions like `2 * 3 * 4` stay literal.
const INLINE_EMPHASIS_PATTERN =
  /\*\*\*([^\s*](?:[^*\n]*[^\s*])?)\*\*\*|\*\*([^\s*](?:[^*\n]*[^\s*])?)\*\*|==([^\s=](?:[^=\n]*[^\s=])?)==|\*([^\s*](?:[^*\n]*[^\s*])?)\*/g;

export function parseInlineEmphasis(input: string): EmphasisSegment[] {
  if (!input) return [];
  if (!input.includes('*') && !input.includes('=')) {
    return [{ text: input, emphasized: false }];
  }

  const segments: EmphasisSegment[] = [];
  let lastIndex = 0;
  INLINE_EMPHASIS_PATTERN.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = INLINE_EMPHASIS_PATTERN.exec(input)) !== null) {
    const start = match.index;
    if (start > lastIndex) {
      segments.push({ text: input.slice(lastIndex, start), emphasized: false });
    }
    const inner = match[1] ?? match[2] ?? match[3] ?? match[4] ?? '';
    if (inner.length > 0) {
      segments.push({ text: inner, emphasized: true });
    } else {
      segments.push({ text: match[0], emphasized: false });
    }
    lastIndex = start + match[0].length;
  }

  if (lastIndex < input.length) {
    segments.push({ text: input.slice(lastIndex), emphasized: false });
  }

  return segments.length > 0 ? segments : [{ text: input, emphasized: false }];
}

export function stripInlineEmphasisMarkers(input: string): string {
  if (!input || (!input.includes('*') && !input.includes('='))) return input;
  return parseInlineEmphasis(input)
    .map((seg) => seg.text)
    .join('');
}

export function toggleWholeTextEmphasis(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return text;

  const fullWrappedMatch = text.match(/^(\s*)\*\*([^\s*](?:[^*\n]*[^\s*])?)\*\*(\s*)$/);
  if (fullWrappedMatch) {
    return `${fullWrappedMatch[1]}${fullWrappedMatch[2]}${fullWrappedMatch[3]}`;
  }

  const singleWrappedMatch = text.match(/^(\s*)\*([^\s*](?:[^*\n]*[^\s*])?)\*(\s*)$/);
  if (singleWrappedMatch) {
    return `${singleWrappedMatch[1]}${singleWrappedMatch[2]}${singleWrappedMatch[3]}`;
  }

  const lead = text.match(/^\s*/)?.[0] ?? '';
  const trail = text.match(/\s*$/)?.[0] ?? '';
  const core = text.slice(lead.length, text.length - trail.length);
  const candidate = `${lead}**${core}**${trail}`;
  return candidate.length <= MAX_NODE_TEXT_LENGTH ? candidate : text;
}

export function toggleEmphasisAroundSelection(
  value: string,
  selStart: number,
  selEnd: number
): { nextValue: string; nextStart: number; nextEnd: number } {
  const start = Math.max(0, Math.min(selStart, value.length));
  const end = Math.max(start, Math.min(selEnd, value.length));

  if (start < end) {
    const selected = value.slice(start, end);

    // Case 1: selection itself starts and ends with `**`
    if (selected.length > 4 && selected.startsWith('**') && selected.endsWith('**')) {
      const inner = selected.slice(2, -2);
      const nextValue = value.slice(0, start) + inner + value.slice(end);
      return { nextValue, nextStart: start, nextEnd: start + inner.length };
    }

    // Case 2: `**` sits immediately around the selection
    if (
      start >= 2 &&
      end + 2 <= value.length &&
      value.slice(start - 2, start) === '**' &&
      value.slice(end, end + 2) === '**'
    ) {
      const nextValue = value.slice(0, start - 2) + selected + value.slice(end + 2);
      return { nextValue, nextStart: start - 2, nextEnd: end - 2 };
    }

    // Case 3: wrap selected range in `**...**` (trimming outer spaces outside markers)
    const leadSpace = selected.match(/^\s*/)?.[0] ?? '';
    const trailSpace = selected.match(/\s*$/)?.[0] ?? '';
    const core = selected.slice(leadSpace.length, selected.length - trailSpace.length);
    if (!core) {
      return { nextValue: value, nextStart: start, nextEnd: end };
    }
    const nextValue =
      value.slice(0, start) + leadSpace + `**${core}**` + trailSpace + value.slice(end);
    if (nextValue.length > MAX_NODE_TEXT_LENGTH) {
      return { nextValue: value, nextStart: start, nextEnd: end };
    }
    const innerStart = start + leadSpace.length + 2;
    return {
      nextValue,
      nextStart: innerStart,
      nextEnd: innerStart + core.length,
    };
  }

  // No selection: toggle whole node emphasis when cursor is at start/end, or insert `****` in-place
  if (value.trim().length > 0 && (start === 0 || start === value.length)) {
    const toggled = toggleWholeTextEmphasis(value);
    if (toggled !== value) {
      return { nextValue: toggled, nextStart: toggled.length, nextEnd: toggled.length };
    }
  }

  if (value.length + 4 > MAX_NODE_TEXT_LENGTH) {
    return { nextValue: value, nextStart: start, nextEnd: end };
  }
  const nextValue = value.slice(0, start) + '****' + value.slice(end);
  return { nextValue, nextStart: start + 2, nextEnd: start + 2 };
}
