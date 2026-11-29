import urlRegex from "url-regex";

const NAMED_HTML_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  ndash: "\u2013",
  mdash: "\u2014",
  hellip: "\u2026",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201c",
  rdquo: "\u201d",
  copy: "\u00a9",
  reg: "\u00ae",
  trade: "\u2122",
};

const TRAILING_PUNCTUATION_RE = /[.,;:!?'"><]+$/;
const HTTP_URL_PREFIX_RE = /^https?:\/\//i;
const BRACKET_PAIRS = [
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
];

/**
 * Decode HTML entities in a string using DOMParser when available, with a pure-JS fallback.
 */
export const decodeHTML = (input) => {
  if (input == null || input === "") {
    return "";
  }
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(input, "text/html");
    return doc.documentElement?.textContent ?? "";
  }
  return String(input).replace(
    /&(#\d+|#x[0-9a-fA-F]+|[a-zA-Z]+);/g,
    (match, entity) => {
      if (entity.startsWith("#x") || entity.startsWith("#X")) {
        const code = Number.parseInt(entity.slice(2), 16);
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      if (entity.startsWith("#")) {
        const code = Number.parseInt(entity.slice(1), 10);
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      return NAMED_HTML_ENTITIES[entity] ?? match;
    },
  );
};

/**
 * Extract and normalize the document <title> from an HTML string.
 */
export const extractTitleFromHTML = (html) => {
  if (typeof html !== "string" || html === "") {
    return "";
  }
  const matches = html.match(/<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i);
  if (!matches || matches[1] == null) {
    return "";
  }
  return decodeHTML(matches[1]).replace(/\s+/g, " ").trim();
};

const findMatchingBracket = (text, openIndex) => {
  let i = openIndex + 1;
  let depth = 1;
  while (i < text.length && depth > 0) {
    const ch = text[i];
    if (ch === "\n" || ch === "\r") {
      return -1;
    }
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "[") {
      depth += 1;
    } else if (ch === "]") {
      depth -= 1;
    }
    if (depth > 0) {
      i += 1;
    }
  }
  return depth === 0 ? i : -1;
};

const tryReadOrgLinkEnd = (text, start) => {
  let i = start + 2;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\n" || ch === "\r") {
      return -1;
    }
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "]") {
      if (text[i + 1] === "]") {
        return i + 2;
      }
      if (text[i + 1] === "[") {
        const p2End = findMatchingBracket(text, i + 1);
        return p2End !== -1 && text[p2End + 1] === "]" ? p2End + 2 : -1;
      }
    }
    i += 1;
  }
  return -1;
};

const tryReadMarkdownLinkEnd = (text, start) => {
  const closeBracket = findMatchingBracket(text, start);
  if (closeBracket === -1 || text[closeBracket + 1] !== "(") {
    return -1;
  }

  let k = closeBracket + 2;
  while (k < text.length && (text[k] === " " || text[k] === "\t")) {
    k += 1;
  }
  if (k >= text.length || text[k] === "\n" || text[k] === "\r") {
    return -1;
  }

  if (text[k] === "<") {
    k += 1;
    while (k < text.length && text[k] !== ">") {
      if (text[k] === "\n" || text[k] === "\r") {
        return -1;
      }
      k += text[k] === "\\" ? 2 : 1;
    }
    if (text[k] !== ">") {
      return -1;
    }
    k += 1;
    while (k < text.length && text[k] !== ")") {
      if (text[k] === "\n" || text[k] === "\r") {
        return -1;
      }
      k += 1;
    }
    return text[k] === ")" ? k + 1 : -1;
  }

  let parenDepth = 1;
  let inQuote = null;
  const destStart = k;
  while (k < text.length && parenDepth > 0) {
    const ch = text[k];
    if (ch === "\n" || ch === "\r") {
      return -1;
    }
    if (ch === "\\") {
      k += 2;
      continue;
    }
    if (inQuote) {
      if (ch === inQuote) {
        inQuote = null;
      }
    } else if ((ch === '"' || ch === "'") && /\s/.test(text[k - 1] ?? "")) {
      inQuote = ch;
    } else if (ch === "(") {
      parenDepth += 1;
    } else if (ch === ")") {
      parenDepth -= 1;
    }
    if (parenDepth > 0) {
      k += 1;
    }
  }
  if (parenDepth !== 0) {
    return -1;
  }
  if (text.slice(destStart, k).trim().length === 0) {
    return -1;
  }
  return k + 1;
};

/**
 * Find character spans [start, end) of existing Markdown ([text](url)) and Org ([[url][text]] / [[url]]) links.
 */
export const findFormattedLinkRanges = (text) => {
  if (typeof text !== "string" || text === "") {
    return [];
  }
  const ranges = [];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\\") {
      i += 1;
      continue;
    }
    if (text[i] === "[" && text[i + 1] === "[") {
      const end = tryReadOrgLinkEnd(text, i);
      if (end !== -1) {
        ranges.push({ start: i, end });
        i = end - 1;
      }
      continue;
    }
    if (text[i] === "[") {
      const end = tryReadMarkdownLinkEnd(text, i);
      if (end !== -1) {
        ranges.push({ start: i, end });
        i = end - 1;
      }
    }
  }
  return ranges;
};

const countChar = (str, ch) => {
  let count = 0;
  for (let i = 0; i < str.length; i += 1) {
    if (str[i] === ch) {
      count += 1;
    }
  }
  return count;
};

/**
 * Strip trailing prose punctuation and unbalanced closing brackets/parens from a candidate URL.
 */
export const trimTrailingUrlPunctuation = (rawUrl) => {
  if (typeof rawUrl !== "string") {
    return "";
  }
  let url = rawUrl;
  let prev;
  do {
    prev = url;
    url = url.replace(TRAILING_PUNCTUATION_RE, "");
    for (const [open, close] of BRACKET_PAIRS) {
      while (
        url.endsWith(close) &&
        countChar(url, close) > countChar(url, open)
      ) {
        url = url.slice(0, -1);
      }
    }
  } while (url !== prev);
  return url;
};

const collectUnformattedSegments = (text, formattedRanges) => {
  const segments = [];
  let cursor = 0;
  for (const range of formattedRanges) {
    if (range.start > cursor) {
      segments.push({ start: cursor, text: text.slice(cursor, range.start) });
    }
    cursor = Math.max(cursor, range.end);
  }
  if (cursor < text.length) {
    segments.push({ start: cursor, text: text.slice(cursor) });
  }
  return segments;
};

/**
 * Extract bare HTTP(S) URL spans { url, start, end } outside already formatted Markdown/Org links.
 */
export const extractBareUrls = (text) => {
  if (typeof text !== "string" || text === "") {
    return [];
  }
  const formattedRanges = findFormattedLinkRanges(text);
  const segments = collectUnformattedSegments(text, formattedRanges);
  const matcher = urlRegex({ strict: true });
  const results = [];

  for (const segment of segments) {
    matcher.lastIndex = 0;
    for (const match of segment.text.matchAll(matcher)) {
      const cleaned = trimTrailingUrlPunctuation(match[0]);
      if (!cleaned || !HTTP_URL_PREFIX_RE.test(cleaned)) {
        continue;
      }
      const start = segment.start + match.index;
      results.push({
        url: cleaned,
        start,
        end: start + cleaned.length,
      });
    }
  }
  return results;
};

/**
 * Return the cleaned URL if the trimmed input text consists solely of a single bare HTTP(S) URL.
 */
export const extractSingleUrl = (text) => {
  if (typeof text !== "string") {
    return null;
  }
  const trimmed = text.trim();
  if (!trimmed) {
    return null;
  }
  const urls = extractBareUrls(trimmed);
  if (
    urls.length === 1 &&
    urls[0].start === 0 &&
    urls[0].end === trimmed.length
  ) {
    return urls[0].url;
  }
  return null;
};

/**
 * Format a URL and title according to Logseq's preferredFormat ("markdown" or "org").
 */
export const formatLink = (url, title, preferredFormat = "markdown") => {
  if (preferredFormat === "markdown") {
    const escapedTitle = title.replace(/([[\]])/g, "\\$1");
    return `[${escapedTitle}](${url})`;
  }
  if (preferredFormat === "org") {
    return `[[${url}][${title}]]`;
  }
  return url;
};

/**
 * Replace a single { start, end } span in text with a replacement string.
 */
export const replaceUrlSpan = (text, span, replacement) =>
  `${text.slice(0, span.start)}${replacement}${text.slice(span.end)}`;
