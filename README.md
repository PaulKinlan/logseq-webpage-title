# Get Webpage title

This logseq plugin will extract the title of a web page and wrap the URL in markdown syntax to make it a little easier to read.

Simply type `/title` in the block and it will find the first link after the command and wrap it.

For example:

- `https://paul.kinlan.me/ contains some really great info /title check out https://paul.kinlan.me/missing-the-trajectory/` it will output `https://paul.kinlan.me/ contains some really great info check out [Missing the trajectory](https://paul.kinlan.me/missing-the-trajectory/)`. Note it only adds after `/title` and not for the link at the start.

![Demo](./Linkify.gif)

## Commands & Shortcuts

- `/Title` (and **Get Link Titles** in the block context menu): Converts all bare HTTP(S) URLs in the block into Markdown or Org-mode links (skipping links that are already formatted).
- `/Title After Cursor` / `/Title Before Cursor`: Converts the first bare URL after or before the editing cursor.
- `/Smart Title`: If the cursor is inside or at the boundary of a bare URL, converts only that URL; otherwise if the clipboard contains a URL, pastes it with its title; when whole block(s) are selected, converts all bare URLs in the selection.
- `/Paste Link with Title`: Pastes a URL from the clipboard formatted with its webpage title.

Keyboard shortcuts for each command can be configured in the plugin settings.

## Limitations

- It operates cookieless so can't access any pages that would be behind a login or paywall.
