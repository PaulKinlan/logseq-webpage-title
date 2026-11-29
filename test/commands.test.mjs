import { after, before, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { createCommands } from "../src/commands.mjs";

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

const createMockEnv = ({
  content = "",
  editingContent,
  editing = true,
  cursorPos = 0,
  preferredFormat = "markdown",
  selectedBlocks = [],
  titles = {},
  clipboardText = "",
  clipboardError = null,
  settings = {},
  getBlockOverride = null,
} = {}) => {
  let blockContent = content;
  const shownMessages = [];
  const registeredCommands = [];
  const unregisteredIds = [];
  const updateBlock = mock.fn(async (_uuid, nextText) => {
    blockContent = nextText;
  });

  const logseq = {
    baseInfo: { id: "kinlan_webpage_title-im3ruv4ub" },
    settings,
    App: {
      getUserConfigs: mock.fn(async () => ({ preferredFormat })),
      registerCommandPalette: mock.fn((opts, handler) => {
        const unregister = mock.fn();
        registeredCommands.push({ opts, handler, unregister });
        return unregister;
      }),
      unregisterPluginSimpleCommand: mock.fn(async (id) => {
        unregisteredIds.push(id);
      }),
    },
    UI: {
      showMsg: mock.fn((msg) => {
        shownMessages.push(msg);
      }),
    },
    Editor: {
      checkEditing: mock.fn(async () => editing),
      getEditingBlockContent: mock.fn(async () =>
        editingContent !== undefined ? editingContent : blockContent,
      ),
      getEditingCursorPosition: mock.fn(async () =>
        cursorPos === null ? null : { pos: cursorPos },
      ),
      getBlock: mock.fn(async () =>
        getBlockOverride
          ? getBlockOverride()
          : { uuid: "block-1", content: blockContent },
      ),
      getCurrentBlock: mock.fn(async () => ({
        uuid: "block-1",
        content: blockContent,
      })),
      getSelectedBlocks: mock.fn(async () => selectedBlocks),
      updateBlock,
    },
  };

  const fetchImpl = mock.fn(async (url) => {
    const entry = titles[url];
    if (entry instanceof Error) {
      throw entry;
    }
    if (entry && typeof entry === "object") {
      return {
        ok: entry.ok ?? true,
        status: entry.status ?? 200,
        headers: {
          get: (name) =>
            name.toLowerCase() === "content-type"
              ? (entry.contentType ?? "text/html")
              : null,
        },
        text: async () => entry.html ?? "",
      };
    }
    if (typeof entry === "string") {
      return {
        ok: true,
        status: 200,
        headers: { get: () => "text/html; charset=utf-8" },
        text: async () => `<html><head><title>${entry}</title></head></html>`,
      };
    }
    return {
      ok: false,
      status: 404,
      headers: { get: () => "text/html" },
      text: async () => "<title>404 Not Found</title>",
    };
  });

  const clipboard = {
    readText: mock.fn(async () => {
      if (clipboardError) {
        throw clipboardError;
      }
      return clipboardText;
    }),
  };

  const commands = createCommands({ logseq, fetchImpl, clipboard });
  return {
    logseq,
    commands,
    fetchImpl,
    updateBlock,
    shownMessages,
    registeredCommands,
    unregisteredIds,
    getContent: () => blockContent,
  };
};

describe("commands bug fixes & idempotency", () => {
  it("is idempotent when invoked repeatedly on markdown and org links (#28)", async () => {
    const env = createMockEnv({
      content: "Check https://a.com and https://b.com",
      editing: false,
      titles: {
        "https://a.com": "Site A",
        "https://b.com": "Site B",
      },
    });

    await env.commands.replaceAllTitle({ uuid: "block-1" });
    assert.equal(
      env.getContent(),
      "Check [Site A](https://a.com) and [Site B](https://b.com)",
    );
    assert.equal(env.updateBlock.mock.calls.length, 1);

    await env.commands.replaceAllTitle({ uuid: "block-1" });
    assert.equal(
      env.getContent(),
      "Check [Site A](https://a.com) and [Site B](https://b.com)",
    );
    assert.equal(env.updateBlock.mock.calls.length, 1);

    const orgEnv = createMockEnv({
      content: "Check https://a.com",
      editing: false,
      preferredFormat: "org",
      titles: { "https://a.com": "Site A" },
    });

    await orgEnv.commands.replaceAllTitle({ uuid: "block-1" });
    assert.equal(orgEnv.getContent(), "Check [[https://a.com][Site A]]");
    await orgEnv.commands.replaceAllTitle({ uuid: "block-1" });
    assert.equal(orgEnv.getContent(), "Check [[https://a.com][Site A]]");
    assert.equal(orgEnv.updateBlock.mock.calls.length, 1);
  });

  it("handles duplicate bare URLs and trailing commas cleanly (#24)", async () => {
    const env = createMockEnv({
      content: "Links: https://a.com, and https://a.com.",
      editing: false,
      titles: { "https://a.com": "Alpha" },
    });

    await env.commands.handleBlockContextMenu({ uuid: "block-1" });
    assert.equal(
      env.getContent(),
      "Links: [Alpha](https://a.com), and [Alpha](https://a.com).",
    );
  });

  it("uses live uncommitted editing content when DB block is empty/stale (#14)", async () => {
    const env = createMockEnv({
      content: "",
      editingContent: "https://paul.kinlan.me ",
      editing: "block-1",
      cursorPos: 23,
      titles: { "https://paul.kinlan.me": "Paul Kinlan" },
      getBlockOverride: () => null,
    });

    await env.commands.replaceTitleBeforeCommand({ uuid: "block-1" });
    assert.equal(env.getContent(), "[Paul Kinlan](https://paul.kinlan.me) ");
  });

  it("does not throw when block has no URLs or no cursor", async () => {
    const env = createMockEnv({
      content: "just plain text",
      editing: "block-1",
      cursorPos: 5,
    });
    await env.commands.replaceTitleBeforeCommand({ uuid: "block-1" });
    await env.commands.replaceTitleAfterCommand({ uuid: "block-1" });
    await env.commands.replaceAllTitle({ uuid: "block-1" });
    assert.equal(env.updateBlock.mock.calls.length, 0);
  });

  it("replaces URL after or before cursor without chopping or crossing cursor", async () => {
    const afterEnv = createMockEnv({
      content: "https://a.com and https://a.com",
      editing: "block-1",
      cursorPos: 15,
      titles: { "https://a.com": "Alpha" },
    });
    await afterEnv.commands.replaceTitleAfterCommand({ uuid: "block-1" });
    assert.equal(
      afterEnv.getContent(),
      "https://a.com and [Alpha](https://a.com)",
    );

    const beforeEnv = createMockEnv({
      content: "https://a.com and https://a.com",
      editing: "block-1",
      cursorPos: 14,
      titles: { "https://a.com": "Alpha" },
    });
    await beforeEnv.commands.replaceTitleBeforeCommand({ uuid: "block-1" });
    assert.equal(
      beforeEnv.getContent(),
      "[Alpha](https://a.com) and https://a.com",
    );
  });

  it("handles HTTP errors, network failures, and non-HTML responses safely", async () => {
    const env = createMockEnv({
      content: "https://missing.test https://down.test https://img.test",
      editing: false,
      titles: {
        "https://down.test": new Error("network down"),
        "https://img.test": {
          ok: true,
          contentType: "image/png",
          html: "<title>Ignored</title>",
        },
      },
    });

    await env.commands.replaceAllTitle({ uuid: "block-1" });
    assert.equal(
      env.getContent(),
      "https://missing.test https://down.test https://img.test",
    );
    assert.equal(env.updateBlock.mock.calls.length, 0);
    assert.equal(env.shownMessages.length, 3);
  });

  it("keeps URLs without titles untouched while converting valid ones in the same block", async () => {
    const env = createMockEnv({
      content: "https://good.test and https://empty.test",
      editing: false,
      titles: {
        "https://good.test": "Good Title",
        "https://empty.test": "",
      },
    });

    await env.commands.replaceAllTitle({ uuid: "block-1" });
    assert.equal(
      env.getContent(),
      "[Good Title](https://good.test) and https://empty.test",
    );
    assert.deepEqual(env.shownMessages, [
      "No title found for https://empty.test",
    ]);
  });
});

describe("smart shortcut (#26), paste with title (#8), and shortcut registration", () => {
  it("converts only the URL under cursor in Smart Title mode", async () => {
    const env = createMockEnv({
      content: "First https://a.com and https://b.com",
      editing: "block-1",
      cursorPos: 10,
      titles: {
        "https://a.com": "Alpha",
        "https://b.com": "Beta",
      },
    });

    await env.commands.replaceSmartTitle({ uuid: "block-1" });
    assert.equal(
      env.getContent(),
      "First [Alpha](https://a.com) and https://b.com",
    );
  });

  it("pastes clipboard URL with title when cursor is not in a URL", async () => {
    const env = createMockEnv({
      content: "Note: ",
      editing: "block-1",
      cursorPos: 6,
      clipboardText: "  https://clip.test/post  ",
      titles: { "https://clip.test/post": "Clip Post" },
    });

    await env.commands.replaceSmartTitle({ uuid: "block-1" });
    assert.equal(env.getContent(), "Note: [Clip Post](https://clip.test/post)");
  });

  it("converts all URLs across selected blocks when not editing", async () => {
    const env = createMockEnv({
      editing: false,
      cursorPos: null,
      selectedBlocks: [
        { uuid: "b1", content: "One https://a.com" },
        { uuid: "b2", content: "Two https://b.com," },
      ],
      titles: {
        "https://a.com": "Alpha",
        "https://b.com": "Beta",
      },
    });

    await env.commands.replaceSmartTitle({});
    assert.equal(env.updateBlock.mock.calls.length, 2);
    assert.deepEqual(env.updateBlock.mock.calls[0].arguments, [
      "b1",
      "One [Alpha](https://a.com)",
    ]);
    assert.deepEqual(env.updateBlock.mock.calls[1].arguments, [
      "b2",
      "Two [Beta](https://b.com),",
    ]);
  });

  it("supports Paste Link with Title command and warns on non-URL clipboard", async () => {
    const okEnv = createMockEnv({
      content: "Check ",
      editing: "block-1",
      cursorPos: 6,
      clipboardText: "https://a.com",
      titles: { "https://a.com": "Alpha" },
    });
    await okEnv.commands.pasteLinkWithTitle({ uuid: "block-1" });
    assert.equal(okEnv.getContent(), "Check [Alpha](https://a.com)");

    const badEnv = createMockEnv({
      content: "Check ",
      editing: "block-1",
      cursorPos: 6,
      clipboardText: "not a url",
    });
    await badEnv.commands.pasteLinkWithTitle({ uuid: "block-1" });
    assert.equal(badEnv.getContent(), "Check ");
    assert.ok(
      badEnv.shownMessages.includes("Clipboard does not contain a URL"),
    );
  });

  it("clears and registers keyboard shortcuts without throwing on `this.logseq`", async () => {
    const env = createMockEnv({
      settings: {
        ReplaceAllTitle: "mod+t",
        ReplaceTitleAfter: "",
        ReplaceTitleBefore: null,
        SmartTitle: "mod+shift+t",
        PasteLinkWithTitle: "mod+shift+v",
      },
    });

    await env.commands.clearKeyboardShortcuts();
    assert.deepEqual(env.unregisteredIds, ["kinlan_webpage_title-im3ruv4ub"]);

    env.commands.registerKeyboardShortcuts();
    assert.deepEqual(
      env.registeredCommands.map((c) => c.opts.key),
      ["Title", "Smart Title", "Paste Link with Title"],
    );

    await env.commands.clearKeyboardShortcuts();
    for (const cmd of env.registeredCommands) {
      assert.equal(cmd.unregister.mock.calls.length, 1);
    }
  });
});
