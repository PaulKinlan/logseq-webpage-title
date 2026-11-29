import {
  extractBareUrls,
  extractSingleUrl,
  extractTitleFromHTML,
  formatLink,
  replaceUrlSpan,
} from "./links.mjs";

const CONTENT_TYPE_ALLOW_RE = /\b(?:html|xhtml|xml|text\/plain)\b/i;

const readClipboardText = async (clipboard) => {
  if (!clipboard || typeof clipboard.readText !== "function") {
    return "";
  }
  try {
    const text = await clipboard.readText();
    return typeof text === "string" ? text : "";
  } catch {
    return "";
  }
};

export const getLiveBlockContent = async (editor, uuid) => {
  if (!editor) {
    return "";
  }
  const editing = await editor.checkEditing?.();
  const isEditingTarget =
    editing === uuid ||
    editing === true ||
    (editing === undefined &&
      (await editor.getCurrentBlock?.())?.uuid === uuid);

  if (isEditingTarget && typeof editor.getEditingBlockContent === "function") {
    const live = await editor.getEditingBlockContent();
    if (typeof live === "string") {
      return live;
    }
  }

  if (!uuid || typeof editor.getBlock !== "function") {
    return "";
  }
  const block = await editor.getBlock(uuid);
  return typeof block?.content === "string" ? block.content : "";
};

export const resolveTargetBlockUuid = async (editor, payload) => {
  if (typeof payload?.uuid === "string" && payload.uuid !== "") {
    return payload.uuid;
  }
  if (!editor) {
    return null;
  }
  const editing = await editor.checkEditing?.();
  if (typeof editing === "string" && editing !== "") {
    return editing;
  }
  const current = await editor.getCurrentBlock?.();
  if (typeof current?.uuid === "string" && current.uuid !== "") {
    return current.uuid;
  }
  const selected = await editor.getSelectedBlocks?.();
  if (Array.isArray(selected) && typeof selected[0]?.uuid === "string") {
    return selected[0].uuid;
  }
  return null;
};

/**
 * Create Logseq plugin command handlers and shortcut registration helpers with injectable dependencies.
 */
export const createCommands = ({
  logseq,
  fetchImpl = globalThis.fetch,
  clipboard = globalThis.navigator?.clipboard,
}) => {
  const editor = logseq?.Editor;
  const app = logseq?.App;
  const ui = logseq?.UI;

  const notifyNoTitle = (url) => {
    ui?.showMsg?.(`No title found for ${url}`);
  };

  const getTitle = async (url) => {
    if (typeof fetchImpl !== "function") {
      notifyNoTitle(url);
      return "";
    }
    let response;
    try {
      response = await fetchImpl(url);
    } catch {
      notifyNoTitle(url);
      return "";
    }
    if (!response || !response.ok) {
      notifyNoTitle(url);
      return "";
    }
    const contentType = response.headers?.get?.("content-type");
    if (contentType && !CONTENT_TYPE_ALLOW_RE.test(contentType)) {
      notifyNoTitle(url);
      return "";
    }
    const responseText = await response.text();
    const title = extractTitleFromHTML(responseText);
    if (title === "") {
      notifyNoTitle(url);
    }
    return title;
  };

  const getPreferredFormat = async () => {
    const configs = await app?.getUserConfigs?.();
    return configs?.preferredFormat ?? "markdown";
  };

  const replaceSpansInText = async (text, spans) => {
    if (!spans.length) {
      return text;
    }
    const [preferredFormat, titles] = await Promise.all([
      getPreferredFormat(),
      Promise.all(spans.map((span) => getTitle(span.url))),
    ]);

    let updated = text;
    for (let i = spans.length - 1; i >= 0; i -= 1) {
      const title = titles[i];
      if (!title) {
        continue;
      }
      const formatted = formatLink(spans[i].url, title, preferredFormat);
      updated = replaceUrlSpan(updated, spans[i], formatted);
    }
    return updated;
  };

  const replaceAllInBlock = async (uuid, knownContent) => {
    if (!uuid || !editor) {
      return false;
    }
    const content =
      typeof knownContent === "string"
        ? knownContent
        : await getLiveBlockContent(editor, uuid);
    const spans = extractBareUrls(content);
    if (!spans.length) {
      return false;
    }
    const nextText = await replaceSpansInText(content, spans);
    if (nextText !== content) {
      await editor.updateBlock(uuid, nextText);
      return true;
    }
    return false;
  };

  const replaceAllTitle = async (payload) => {
    const uuid = await resolveTargetBlockUuid(editor, payload);
    if (!uuid) {
      return;
    }
    await replaceAllInBlock(uuid);
  };

  const replaceSingleByCursor = async (payload, pickSpan) => {
    const uuid = await resolveTargetBlockUuid(editor, payload);
    if (!uuid || !editor) {
      return;
    }
    const cursor = await editor.getEditingCursorPosition?.();
    if (typeof cursor?.pos !== "number") {
      return;
    }
    const content = await getLiveBlockContent(editor, uuid);
    const target = pickSpan(extractBareUrls(content), cursor.pos);
    if (!target) {
      return;
    }
    const nextText = await replaceSpansInText(content, [target]);
    if (nextText !== content) {
      await editor.updateBlock(uuid, nextText);
    }
  };

  const replaceTitleAfterCommand = (payload) =>
    replaceSingleByCursor(payload, (spans, pos) =>
      spans.find((span) => span.end > pos),
    );

  const replaceTitleBeforeCommand = (payload) =>
    replaceSingleByCursor(payload, (spans, pos) => {
      const before = spans.filter((span) => span.start < pos);
      return before[before.length - 1];
    });

  const formatClipboardUrl = async (url) => {
    const [title, preferredFormat] = await Promise.all([
      getTitle(url),
      getPreferredFormat(),
    ]);
    return title ? formatLink(url, title, preferredFormat) : url;
  };

  const pasteLinkWithTitle = async (payload) => {
    if (!editor) {
      return;
    }
    const clipboardText = await readClipboardText(clipboard);
    const url = extractSingleUrl(clipboardText);
    if (!url) {
      ui?.showMsg?.("Clipboard does not contain a URL");
      return;
    }

    const formatted = await formatClipboardUrl(url);
    const uuid = await resolveTargetBlockUuid(editor, payload);
    const editing = await editor.checkEditing?.();
    const cursor = editing ? await editor.getEditingCursorPosition?.() : null;

    if (uuid && typeof cursor?.pos === "number") {
      const content = await getLiveBlockContent(editor, uuid);
      const nextText = `${content.slice(0, cursor.pos)}${formatted}${content.slice(cursor.pos)}`;
      await editor.updateBlock(uuid, nextText);
      return;
    }

    if (typeof editor.insertAtEditingCursor === "function" && editing) {
      await editor.insertAtEditingCursor(formatted);
      return;
    }

    if (uuid) {
      const content = await getLiveBlockContent(editor, uuid);
      const separator = content && !/\s$/.test(content) ? " " : "";
      await editor.updateBlock(uuid, `${content}${separator}${formatted}`);
    }
  };

  const replaceSmartTitle = async (payload) => {
    if (!editor) {
      return;
    }
    const editing = await editor.checkEditing?.();
    const cursor = editing ? await editor.getEditingCursorPosition?.() : null;

    if (!editing || typeof cursor?.pos !== "number") {
      const selectedBlocks = await editor.getSelectedBlocks?.();
      if (Array.isArray(selectedBlocks) && selectedBlocks.length > 0) {
        for (const block of selectedBlocks) {
          await replaceAllInBlock(block.uuid, block.content);
        }
        return;
      }
      const uuid = await resolveTargetBlockUuid(editor, payload);
      if (uuid) {
        await replaceAllInBlock(uuid);
      }
      return;
    }

    const uuid =
      typeof editing === "string"
        ? editing
        : await resolveTargetBlockUuid(editor, payload);
    if (!uuid) {
      return;
    }

    const content = await getLiveBlockContent(editor, uuid);
    const spans = extractBareUrls(content);
    const touching = spans.find(
      (span) => span.start <= cursor.pos && cursor.pos <= span.end,
    );

    if (touching) {
      const nextText = await replaceSpansInText(content, [touching]);
      if (nextText !== content) {
        await editor.updateBlock(uuid, nextText);
      }
      return;
    }

    const clipboardText = await readClipboardText(clipboard);
    const clipboardUrl = extractSingleUrl(clipboardText);
    if (clipboardUrl) {
      const formatted = await formatClipboardUrl(clipboardUrl);
      const nextText = `${content.slice(0, cursor.pos)}${formatted}${content.slice(cursor.pos)}`;
      await editor.updateBlock(uuid, nextText);
    }
  };

  const registeredUnregisters = [];

  const clearKeyboardShortcuts = async () => {
    while (registeredUnregisters.length > 0) {
      const unregister = registeredUnregisters.pop();
      try {
        unregister();
      } catch {
        // Ignore stale command unregister failures during reload.
      }
    }
    if (
      typeof app?.unregisterPluginSimpleCommand === "function" &&
      logseq?.baseInfo?.id
    ) {
      try {
        return await app.unregisterPluginSimpleCommand(logseq.baseInfo.id);
      } catch {
        return undefined;
      }
    }
    return undefined;
  };

  const registerKeyboardShortcuts = () => {
    const settings = logseq?.settings ?? {};
    const bindings = [
      {
        settingKey: "ReplaceAllTitle",
        key: "Title",
        label: "Logseq-webpage-title: Replace all titles",
        handler: replaceAllTitle,
      },
      {
        settingKey: "ReplaceTitleAfter",
        key: "Title After Cursor",
        label: "Logseq-webpage-title: Replace the title after",
        handler: replaceTitleAfterCommand,
      },
      {
        settingKey: "ReplaceTitleBefore",
        key: "Title Before Cursor",
        label: "Logseq-webpage-title: Replace the title before",
        handler: replaceTitleBeforeCommand,
      },
      {
        settingKey: "SmartTitle",
        key: "Smart Title",
        label: "Logseq-webpage-title: Smart replace title",
        handler: replaceSmartTitle,
      },
      {
        settingKey: "PasteLinkWithTitle",
        key: "Paste Link with Title",
        label: "Logseq-webpage-title: Paste link with title",
        handler: pasteLinkWithTitle,
      },
    ];

    for (const { settingKey, key, label, handler } of bindings) {
      const binding = settings[settingKey];
      if (typeof binding === "string" && binding.trim() !== "") {
        const unregister = app?.registerCommandPalette?.(
          {
            key,
            label,
            keybinding: {
              binding,
              mode: "global",
            },
          },
          handler,
        );
        if (typeof unregister === "function") {
          registeredUnregisters.push(unregister);
        }
      }
    }
  };

  return {
    getTitle,
    replaceAllTitle,
    replaceTitleAfterCommand,
    replaceTitleBeforeCommand,
    replaceSmartTitle,
    pasteLinkWithTitle,
    handleBlockContextMenu: replaceAllTitle,
    clearKeyboardShortcuts,
    registerKeyboardShortcuts,
  };
};
