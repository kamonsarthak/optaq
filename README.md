# optaq

Send text, links, images and files between your phone and your laptop over your own Wi-Fi.
No accounts, no cloud, no app to install on the phone.

<!-- Demo GIF: record one, save it as docs/demo.gif, and replace the next line with ![optaq demo](docs/demo.gif) -->
> _Demo GIF goes here_

## Install

You need [Node.js](https://nodejs.org) 20 or newer on the laptop.

```sh
npx optaq
```

Or install it for good, which gives you the shorter `opta` command:

```sh
npm install -g optaq
opta
```

> Use `npx optaq`, not `npx opta`. An unrelated package is already called `opta` on npm.

## First run

1. Run `opta`. Your browser opens the laptop page, and a QR code shows there and in the terminal.
2. Point your phone camera at the code and open the link. The phone is now paired.
3. Optional: add the page to your phone's home screen.

From then on the phone reconnects by itself whenever `opta` is running.

## What you can do

- **Phone to laptop:** type or paste text, or tap **Photos** or **Files**. Things appear on the laptop straight away, and files are saved to `~/Downloads/optaq`. There is nothing to download.
- **Laptop to phone:** drop files anywhere on the page, paste, or type in the box. On the phone, tap **Save to phone** to keep a file.
- **Name files before sending:** picked files wait in the box until you press **Send**, and each name can be changed first.
- **Sent and Received:** both pages keep a history of each, which survives restarts. Removing something on the laptop removes it from both, with a few seconds to undo.
- Files stream straight to disk, so the only size limit is free space.

## Commands

| Command | What it does |
| --- | --- |
| `opta` | Start, and open the laptop page |
| `opta --port 8000` | Use another port (default 7777) |
| `opta --dir ~/Desktop/inbox` | Save received files somewhere else |
| `opta --no-open` | Start without opening the browser |
| `opta devices` | List paired phones |
| `opta unpair <name>` | Remove a phone. It is signed out at once |

`optaq` works in place of `opta` everywhere.

To make a port or folder permanent, put it in `~/.optaq/config.json`:

```json
{ "port": 8000, "dir": "~/Desktop/inbox" }
```

Keep the port the same once phones are paired. A phone's pairing belongs to the address it was made on.

## Security

- Everything stays on your local network. optaq makes no outside connections.
- A QR code works once and expires: after 10 minutes on the laptop page, after an hour in the terminal. It is swapped for a random 256-bit secret, unique to each phone. The laptop only stores a hash of it, in `~/.optaq/devices.json`.
- Requests from unpaired devices are rejected. The laptop page only opens on the laptop itself, and other websites can't talk to it.
- **Traffic is plain HTTP, not encrypted by optaq.** Your Wi-Fi password protects it from outsiders, but someone on the same network with the right tools could read it, including a phone's secret. Use it on networks you trust, not on café or hotel Wi-Fi.
- **Open** only launches common document, image, audio, video and archive types. Anything that could run code is shown in its folder instead.
- The last 5000 items, including text, are remembered in `~/.optaq/history.json`, with small picture previews in `~/.optaq/thumbs`. Remove an item on the laptop page to forget it.
- Files sent from the laptop are copied to `~/.optaq/outbox` so the phone can fetch them later. Past 5 GB, the oldest copies are cleared. They stay listed in the history.

## If the phone can't connect

- Put both devices on the same Wi-Fi, and turn off any VPN.
- Allow Node.js through the laptop's firewall. On Windows, if your Wi-Fi is marked as a public network, allow it there too.
- Guest and office networks often stop devices from seeing each other. A phone hotspot works.
- If `optaq.local` doesn't open, use the IP address printed in the terminal.
- Keep the phone's screen on during large uploads. Phones pause web pages when they lock.

### About the home-screen app

Browsers only allow service workers on HTTPS. On a local `http://` address, the icon works and opens already paired, but:

- it can't open while the laptop is off, and
- Android adds it as a shortcut, not as a full app.

## Development

```sh
npm install
npm run build      # server and web app into dist/
npm start
npm run typecheck
npm test           # starts real servers and talks to them
npm run test:e2e   # drives both pages in your installed Chrome
```

| Folder | What is in it |
| --- | --- |
| `src/server` | CLI, HTTP and WebSocket server, pairing, storage |
| `src/web/laptop` | Laptop page |
| `src/web/phone` | Phone page |
| `src/shared` | Types used by both sides |

## License

[MIT](LICENSE) © Sarthak Kamon
