# Gitjig keybindings

Gitjig uses its own `config/keybindings.json` inside the selected application home (`~/.gitjig` by
default). Pi and other Pi-based applications do not supply this file. Project settings cannot
override shortcuts. Use `/hotkeys` to see the actual current bindings and application file path.

## Customize shortcuts

Edit the private application file, then run `/reload` in an ordinary conversation editor. For
example:

```json
{
  "tui.editor.deleteToLineStart": "ctrl+t",
  "tui.select.down": "ctrl+n"
}
```

The first shortcut deletes text before the cursor in the native editor and supported text inputs.
The second moves down in selectors, including the Ctrl+G command menu. `/reload` updates existing
editors and new selectors together. Reopening Gitjig reads the same application file. Keep the file
readable and writable only by its owner (mode 0600 on the currently qualified platform).

Supported overrides are the connected `tui.editor.*`, `tui.input.*` and `tui.select.*` actions shown
by the native registry. Unknown action names are rejected. Values are a key string or an array of at
most eight keys. An empty array disables an optional action; submit, confirm and cancel must keep a
key. Key identifiers use the public Pi vocabulary, such as `left`, `ctrl+t`, `alt+left` or
`shift+tab`.

Modifier order and `esc`/`return` spelling are normalized. Autocomplete needs at least one selector
cancel key available after the editor’s copy and undo shortcuts. The default editor uses Ctrl+C for
copy, so setting Ctrl+C as the only selector cancel key requires repair. Add `escape` or another
unused key to `tui.select.cancel`. Selectors outside autocomplete still support their configured
keys.

Some terminal protocols cannot distinguish control-key aliases. Gitjig conservatively rejects
conflicting or intercepted assignments. Grammar acceptance does not guarantee every terminal
transports every chord.

## Open the command menu

Ctrl+G opens Gitjig commands by default. `--command-key ctrl+q` or `--command-key ctrl+p` changes
that invocation's command key; `ctrl+g` remains the default, not an additional simultaneous binding.
Hierarchy Shift+Up/Down, Alt+Enter follow-up, F2–F8, account cancellation/leave, interrupt, exit,
tool expansion and transcript controls remain fixed in this profile. Their actions are not
configurable through this file.

Menu letters also keep their command meanings. Image paste is unavailable. `/hotkeys` shows fixed
controls alongside resolved native keys.

While a command prepares its next screen or finishes a change, the waiting view names the action and
the conversation it was opened from. A restore also names the conversation being restored. Your
draft is kept; Ctrl+D requests exit after pending operations settle. Once a summary is running, you
can use the command menu to navigate to another conversation.

## Troubleshoot a shortcut

Invalid files stop startup with the application path and a repair instruction before entering the
full-screen terminal. Invalid reload keeps previous bindings and presentation. A missing file uses
product defaults. Reload refuses while a dialog or text selection owns the interaction; finish or
clear it first. Changing shortcuts does not submit model input, change the selected model or grant
execution authority.

Modified shortcuts accept English and Korean Dubeolsik key positions in either interface language:
Ctrl+ㅎ invokes Ctrl+G, and native editor controls use the same correspondence. Inside the Ctrl+G
menu, letter commands also accept Korean jamo (for example, J/ㅓ opens projects). Public SDK key
matching takes precedence when the terminal provides physical base-layout information.

Encoded Korean Ctrl/Alt/Super events without that information use the same shared input
normalization for transcript controls, menus, editors and dialogs. Ctrl+Shift+ㄹ opens transcript
search like Ctrl+Shift+F. While search has focus, Ctrl+ㅎ and Ctrl+Shift+ㅎ move between matches.
Escape closes search and restores the draft. Ordinary Korean text and pasted text remain unchanged.

Slash command names accept Dubeolsik input, including composed Hangul; completion resolves them to
the English command name. Arguments, paths, searches and conversation text are not translated. Other
layouts need terminal-provided key information; a plain text terminal cannot expose physical keys
while an IME is still composing text. Shift modifiers keep their separate meaning.

In terminals that report repeats and releases separately, the command key opens or closes the menu
once per press. Menu actions and Alt+Enter also require a press. After Escape closes a list, press
Escape again to cancel a preparation or interrupt a response. Reported repeats from holding the key
stay ignored for that cancellation. Holding a menu navigation key continues to move the selection.

Alt+Enter sends from the focused composer. Transcript search and an open autocomplete list keep
their own keys and leave the draft unsent. If an earlier request needs review, the footer shows the
review shortcut when focus returns to your draft.

## Inspect details and recover a request

Ctrl+O toggles recorded details in the current conversation. File and command payloads and thinking
are folded by default. Compact cards keep the attempted action and known recorded holds; click a
tool card to expand that call, or use Ctrl+O for the full view. Expansion shows original names,
arguments and output. Set `/settings hideThinkingBlock false` to keep thinking visible; this changes
display, not model effort.

Slash completion also searches descriptions in the interface language when the typed word matches no
command name. For example, `/설정` can suggest `settings` in Korean. Selecting a description match
inserts `/settings`; press the submit key again to open it. Name completions keep their existing
behavior. From Ctrl+G then `/`, search by name or description and choose a command without replacing
your draft.

Declared routes such as `/result --delegated` are available directly; other arguments must be typed
in the conversation editor. Close command search before using Ctrl+Shift+F to find text in the
conversation.

Ctrl+G then E opens error details without submitting or replacing the editor text. The detail view
accepts the configured selector Up/Down, PageUp/PageDown, confirm and cancel bindings. It does not
repeat the failed operation.

Ctrl+G then T opens setup and next actions. Product forms place the cursor after a printable
single-line default. The configured delete-to-line-start action (Ctrl+U by default) can replace that
default. Enter keeps an unchanged default and Escape cancels. In terminals that support bracketed
paste, a single-line field rejects an entire paste containing a control character or line break.
The previous text stays editable. Change the text or paste a valid line before confirming.
Defaults containing control characters or line breaks require the explicit CLI or advanced
configuration path. Undo can remove the initial insertion.
