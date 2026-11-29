/*
   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
*/
import "@logseq/libs";
import { createCommands } from "./src/commands.mjs";

const createSettingsSchema = () =>
  logseq.useSettingsSchema([
    {
      key: "ReplaceAllTitle",
      title: "Replace all titles",
      description:
        "The keyboard shortcut to replace all titles in current block. (default: null, e.g. mod+t - Mac: cmd+t | Windows: ctrl+t)",
      type: "string",
      default: null,
    },
    {
      key: "ReplaceTitleAfter",
      title: "Replace the title after",
      description:
        "The keyboard shortcut to replace the first title after cursor. (default: null)",
      type: "string",
      default: null,
    },
    {
      key: "ReplaceTitleBefore",
      title: "Replace the title before",
      description:
        "The keyboard shortcut to replace the first title before cursor. (default: null)",
      type: "string",
      default: null,
    },
    {
      key: "SmartTitle",
      title: "Smart replace title",
      description:
        "Smart shortcut: converts URL at cursor, pastes clipboard URL with title, or converts all URLs in selected block(s). (default: null)",
      type: "string",
      default: null,
    },
    {
      key: "PasteLinkWithTitle",
      title: "Paste link with title",
      description:
        "The keyboard shortcut to paste a URL from the clipboard with its webpage title. (default: null)",
      type: "string",
      default: null,
    },
  ]);

function main() {
  const commands = createCommands({ logseq });

  logseq.Editor.registerBlockContextMenuItem(
    "Get Link Titles",
    commands.handleBlockContextMenu,
  );

  logseq.Editor.registerSlashCommand("Title", commands.replaceAllTitle);
  logseq.Editor.registerSlashCommand(
    "Title After Cursor",
    commands.replaceTitleAfterCommand,
  );
  logseq.Editor.registerSlashCommand(
    "Title Before Cursor",
    commands.replaceTitleBeforeCommand,
  );
  logseq.Editor.registerSlashCommand("Smart Title", commands.replaceSmartTitle);
  logseq.Editor.registerSlashCommand(
    "Paste Link with Title",
    commands.pasteLinkWithTitle,
  );

  createSettingsSchema();
  commands.registerKeyboardShortcuts();

  let shortcutQueue = Promise.resolve();
  logseq.on("settings:changed", () => {
    shortcutQueue = shortcutQueue.then(async () => {
      await commands.clearKeyboardShortcuts();
      commands.registerKeyboardShortcuts();
    });
  });
}

// bootstrap
logseq.ready(main).catch(console.error);
