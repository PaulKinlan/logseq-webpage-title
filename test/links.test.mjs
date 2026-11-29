import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import {
  decodeHTML,
  extractBareUrls,
  extractSingleUrl,
  extractTitleFromHTML,
  findFormattedLinkRanges,
  formatLink,
  replaceUrlSpan,
  trimTrailingUrlPunctuation,
} from "../src/links.mjs";

let prevDOMParser;
let happyWindow;

before(() => {
  prevDOMParser = globalThis.DOMParser;
  happyWindow = new Window();
  globalThis.DOMParser = happyWindow.DOMParser;
});

after(async () => {
  globalThis.DOMParser = prevDOMParser;
  await happyWindow.close();
});

describe("decodeHTML & extractTitleFromHTML", () => {
  it("decodes HTML entities with DOMParser and handles empty inputs", () => {
    assert.equal(decodeHTML(""), "");
    assert.equal(decodeHTML(null), "");
    assert.equal(decodeHTML(undefined), "");
    assert.equal(
      decodeHTML("Tom &amp; Jerry &quot;Show&quot; &#39;24&#x21;"),
      'Tom & Jerry "Show" \'24!',
    );
  });

  it("decodes entities via pure-JS fallback when DOMParser is unavailable", () => {
    const currentDOMParser = globalThis.DOMParser;
    globalThis.DOMParser = undefined;
    try {
      assert.equal(
        decodeHTML("A &amp; B &mdash; &#8217; &#x27; &amp;lt;"),
        "A & B \u2014 \u2019 ' &lt;",
      );
    } finally {
      globalThis.DOMParser = currentDOMParser;
    }
  });

  it("extracts title with attributes, case-insensitivity, and multiline whitespace", () => {
    assert.equal(
      extractTitleFromHTML(
        '<html><head><TITLE lang="en">\n  Hello\n   World &amp; Friends\n</TITLE></head></html>',
      ),
      "Hello World & Friends",
    );
    assert.equal(
      extractTitleFromHTML(
        "<html><head><title>1 &lt; 2 &amp; 3</title></head></html>",
      ),
      "1 < 2 & 3",
    );
    assert.equal(
      extractTitleFromHTML("<html><head><title>a < b</title></head></html>"),
      "a < b",
    );
    assert.equal(
      extractTitleFromHTML("<html><head><title>   </title></head></html>"),
      "",
    );
    assert.equal(
      extractTitleFromHTML("<html><body>no title</body></html>"),
      "",
    );
  });
});

describe("trimTrailingUrlPunctuation", () => {
  it("strips trailing commas, periods, and sentence punctuation (#24)", () => {
    assert.equal(
      trimTrailingUrlPunctuation("https://example.com/foo,"),
      "https://example.com/foo",
    );
    assert.equal(
      trimTrailingUrlPunctuation("https://example.com/foo."),
      "https://example.com/foo",
    );
    assert.equal(
      trimTrailingUrlPunctuation("https://example.com/foo;:"),
      "https://example.com/foo",
    );
    assert.equal(
      trimTrailingUrlPunctuation("https://example.com/foo?"),
      "https://example.com/foo",
    );
    assert.equal(
      trimTrailingUrlPunctuation("https://example.com/foo...,"),
      "https://example.com/foo",
    );
  });

  it("preserves trailing slash, query params, hashes, and internal commas", () => {
    assert.equal(
      trimTrailingUrlPunctuation("https://paul.kinlan.me/"),
      "https://paul.kinlan.me/",
    );
    assert.equal(
      trimTrailingUrlPunctuation(
        "https://example.com/search?q=a,b&page=2#top,",
      ),
      "https://example.com/search?q=a,b&page=2#top",
    );
  });

  it("preserves balanced parens while stripping unbalanced outer parens/brackets", () => {
    assert.equal(
      trimTrailingUrlPunctuation("https://en.wikipedia.org/wiki/Foo_(bar)"),
      "https://en.wikipedia.org/wiki/Foo_(bar)",
    );
    assert.equal(
      trimTrailingUrlPunctuation("https://en.wikipedia.org/wiki/Foo_(bar))"),
      "https://en.wikipedia.org/wiki/Foo_(bar)",
    );
    assert.equal(
      trimTrailingUrlPunctuation("https://en.wikipedia.org/wiki/Foo_(bar),)"),
      "https://en.wikipedia.org/wiki/Foo_(bar)",
    );
    assert.equal(
      trimTrailingUrlPunctuation("https://example.com/foo]"),
      "https://example.com/foo",
    );
  });
});

describe("extractBareUrls & findFormattedLinkRanges", () => {
  it("extracts bare URLs cleanly when followed by commas or wrapped in parens (#24)", () => {
    const text =
      "See https://example.com/a, (also https://example.com/b), and https://en.wikipedia.org/wiki/Foo_(bar).";
    assert.deepEqual(extractBareUrls(text), [
      { url: "https://example.com/a", start: 4, end: 25 },
      { url: "https://example.com/b", start: 33, end: 54 },
      {
        url: "https://en.wikipedia.org/wiki/Foo_(bar)",
        start: 61,
        end: 100,
      },
    ]);
  });

  it("ignores already-formatted Markdown links, images, and Org-mode links (#28)", () => {
    const cases = [
      "[Example](https://example.com)",
      '[With Tooltip](https://example.com "Tooltip Title")',
      "[Angle Dest](<https://example.com/a_(b)>)",
      "[Label (2022)](https://example.com/path)",
      "[Wiki](https://en.wikipedia.org/wiki/Foo_(bar))",
      "[It's fine](https://example.com/it's-ok)",
      "[https://example.com](https://example.com)",
      "[Tag [nested]](https://example.com/nested)",
      "![Img](https://example.com/pic.png)",
      "[[https://example.com][Example Title]]",
      "[[https://example.com/a_(b)][Title (2022)]]",
      "[[https://example.com][Title [1]]]",
      "[[https://example.com]]",
    ];
    for (const input of cases) {
      assert.deepEqual(extractBareUrls(input), [], `failed for: ${input}`);
      assert.ok(
        findFormattedLinkRanges(input).length > 0,
        `no range: ${input}`,
      );
    }
  });

  it("extracts bare URLs alongside existing formatted links and page refs", () => {
    const text =
      "[[Page Name]] [Already](https://a.com) https://a.com and https://b.com,";
    assert.deepEqual(extractBareUrls(text), [
      { url: "https://a.com", start: 39, end: 52 },
      { url: "https://b.com", start: 57, end: 70 },
    ]);
  });

  it("handles unclosed brackets without swallowing following URLs", () => {
    const text = "[broken note https://example.com/foo";
    assert.deepEqual(extractBareUrls(text), [
      { url: "https://example.com/foo", start: 13, end: 36 },
    ]);
  });

  it("extracts duplicate bare URLs with exact offsets", () => {
    const text = "https://a.com and https://a.com";
    assert.deepEqual(extractBareUrls(text), [
      { url: "https://a.com", start: 0, end: 13 },
      { url: "https://a.com", start: 18, end: 31 },
    ]);
  });

  it("extracts URLs with ports, localhost, query params, and hashes", () => {
    const text =
      "Local http://localhost:3000/page?a=1&b=2#sec, IP http://127.0.0.1:8080/ok.";
    assert.deepEqual(extractBareUrls(text), [
      { url: "http://localhost:3000/page?a=1&b=2#sec", start: 6, end: 44 },
      { url: "http://127.0.0.1:8080/ok", start: 49, end: 73 },
    ]);
  });

  it("does not treat plain filenames or prose abbreviations as URLs", () => {
    assert.deepEqual(
      extractBareUrls("Read README.md and run script.sh v1.2"),
      [],
    );
  });
});

describe("extractSingleUrl, formatLink & replaceUrlSpan", () => {
  it("detects single URL strings and rejects multi-word or formatted links", () => {
    assert.equal(
      extractSingleUrl("  https://example.com/foo?x=1  "),
      "https://example.com/foo?x=1",
    );
    assert.equal(extractSingleUrl("text https://example.com"), null);
    assert.equal(extractSingleUrl("https://a.com https://b.com"), null);
    assert.equal(extractSingleUrl("[A](https://a.com)"), null);
    assert.equal(extractSingleUrl(""), null);
  });

  it("formats markdown, org, and fallback links", () => {
    assert.equal(
      formatLink("https://a.com", "Title", "markdown"),
      "[Title](https://a.com)",
    );
    assert.equal(
      formatLink("https://a.com", "[Ask HN] Hello ] World", "markdown"),
      "[\\[Ask HN\\] Hello \\] World](https://a.com)",
    );
    assert.deepEqual(
      extractBareUrls("[\\[Ask HN\\] Hello \\] World](https://a.com)"),
      [],
    );
    assert.equal(
      formatLink("https://a.com", "Title", "org"),
      "[[https://a.com][Title]]",
    );
    assert.equal(
      formatLink("https://a.com", "Title", "unknown"),
      "https://a.com",
    );
  });

  it("replaces a span cleanly", () => {
    const text = "See https://a.com, okay?";
    const [span] = extractBareUrls(text);
    assert.equal(
      replaceUrlSpan(text, span, "[Title](https://a.com)"),
      "See [Title](https://a.com), okay?",
    );
  });
});
