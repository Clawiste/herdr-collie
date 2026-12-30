# In the right-hand panel

Collie can also stand where Herdr shows Files and Changes, to the right of your terminals. There it shows the folder of the terminal you
work in: go to a terminal in another folder and the panel goes along. Which run, tab, filter and search you had is kept for each of the
last five folders. While you type in its filter or search, while its list of targets is open, or while it asks you something, it stays
where it is. A target you choose then stays chosen for that folder, although the terminal has moved to another one: once the list closes,
the panel goes along to the terminal's folder, and `r` runs what is on show there. In a folder where you chose nothing yet and nothing
runs, that is the first pinned target.

It has no ×: `q` closes the right-hand panel, never one of your terminals. While the panel is closed or shows Files or Changes, Collie
lets go of its connection within about a minute. When you come back, it catches up.

## Set it up

Herdr's own layouts cannot be changed, so this takes a copy of one. The mod never changes a layout by itself. If you use a layout of
your own already, see [below](#with-a-layout-of-your-own).

1. Copy Herdr's layout. The window changes to the copy, which looks the same:

   ```sh
   herdr-app do layout.clone '{"name":"main","as":"with-collie"}'
   ```

2. In `~/.config/herdr-app/layouts/with-collie.json`, find `"id": "panel-body"`. Its `children` are `files` and `changes`. Add a third
   one after them, with a comma before it:

   ```json
   {
     "id": "collie",
     "type": "block",
     "content": { "mod": "collie", "props": { "bare": true } }
   }
   ```

3. Add keys to `~/.config/herdr-app/keys.json`, beside `global`. The first puts Collie in the panel, the second opens and closes the
   panel:

   ```json
   {
     "layout:with-collie": {
       "cmd-shift-j": { "command": "layout.select", "args": { "stack": "panel-body", "child": "collie" } },
       "cmd-shift-k": "layout.toggle:panel"
     }
   }
   ```

`cmd-alt-right`, Herdr's key for the pane to the right, gives Collie the keyboard, and so does a click in it. `q` gives it back to the
terminal.

## A button beside Files and Changes

Herdr's tab row has buttons only for its own two, and closes the panel when you switch to another space. To give Collie a button and
have each space remember it, copy the tab row too:

1. Copy the mod:

   ```sh
   herdr-app do mod.clone '{"name":"sheet-tabs","as":"tabs-with-collie"}'
   ```

2. Change three lines and add one in `~/.config/herdr-app/mods/tabs-with-collie/main.js`. The second change keeps room for the third
   button, so that a narrow window shortens the buttons and not the tabs:

   ```diff
   -    const enabled = shared("workspace.panels") ?? ["files", "changes"];
   +    const enabled = [...(shared("workspace.panels") ?? ["files", "changes"]), "collie"];
   ```

   ```diff
   -    const panelWidths = (enabled.includes("files") ? 64 : 0) + (enabled.includes("changes") ? 86 : 0);
   -    const iconWidths = enabled.filter(panel => panel === "files" || panel === "changes").length * 32;
   +    const panelWidths = 72 + (enabled.includes("files") ? 64 : 0) + (enabled.includes("changes") ? 86 : 0);
   +    const iconWidths = 32 + enabled.filter(panel => panel === "files" || panel === "changes").length * 32;
   ```

   ```diff
            .when(panelIcons && enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
   +        .when(panelIcons, el => el.child(panelButton("collie", "Collie", "mods/workspace-chrome/terminal.svg")))
   ```

3. Name the copy in `with-collie.json`:

   ```diff
   -            "mod": "sheet-tabs"
   +            "mod": "tabs-with-collie"
   ```

Herdr does not update copies. These steps were tested with Herdr 0.1.21. `herdr-app do layout.switch '{"name":"main"}'` goes back to
Herdr's own layout.

## With a layout of your own

Do not copy `main`: that would leave your layout. Change the one you use, `~/.config/herdr-app/layouts/<name>.json`:

1. Add the block of step 2 [above](#set-it-up) to the `children` of its `panel-body`. Without a `panel-body` it has no place for Files
   and Changes, and so none for Collie.
2. In the keys of step 3, write `layout:<name>` instead of `layout:with-collie`. If `keys.json` has that section already, add the two
   lines to it.
3. For the button: if your layout names a tab row of your own, make the changes to `main.js` in that one. Else copy `sheet-tabs` and
   name the copy in your layout.
