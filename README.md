# Codex Bottom Terminal

A small macOS launcher that docks the Codex terminal below the chat in the ChatGPT desktop app. The terminal spans the full window width and can be resized by dragging its top edge.

## Requirements

- macOS
- The ChatGPT desktop app installed at `/Applications/ChatGPT.app`
- Node.js available on your `PATH`, or installed through Homebrew at `/opt/homebrew/bin/node` or `/usr/local/bin/node`

## Screenshot

![Screenshot](images/Screenshot_01.png)

## Usage

1. Fully quit ChatGPT with `⌘Q`.
2. Double-click `ChatGPT Bottom Terminal.command` in Finder.
3. Open a local Codex chat and press `⌘J` to show the terminal.

Drag the terminal's top edge to resize it. Double-click the resize handle to restore the default height. The selected height is saved for future launches.

You can also launch it from Terminal:

```sh
./ChatGPT\ Bottom\ Terminal.command
```

Keep the launcher process running while using ChatGPT. Quit ChatGPT normally when finished.

## Verification

Run the built-in layout check against an isolated ChatGPT profile:

```sh
node bottom-terminal.mjs --check
```

The check opens the app briefly, verifies docking and resize behavior, then exits without using your normal profile.

## How it works

`bottom-terminal.mjs` launches ChatGPT with an Electron debugging pipe and injects local CSS and resize controls into app windows. It does not modify the installed application. Because the layout depends on ChatGPT's internal interface, a future desktop app update may break this.

## License

This project is licensed under the GNU General Public License, version 3 (GPL-3.0-only). See [LICENSE](LICENSE) for the full text.
