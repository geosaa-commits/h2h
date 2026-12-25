# h2h while you wait

**Talk to another human while the machine does the work.**

h2h is a [Claude Code](https://code.claude.com) plugin. While Claude works on your prompt, it pairs you with someone else who is waiting too. You see each other's general stack and place, and one big question to start with. When one of your Claudes is done, you get 10 seconds to say goodbye.

If nobody else is waiting, h2h says so. We won't fake a human. That would defeat the whole purpose.

> **Status: early beta.** The rules, the server and the plugin are covered by tests. It has not been used by many people yet.

## Install

In Claude Code 2.1.326 or later (run `claude update` in your terminal if yours is older):

```
/plugin install h2h --marketplace geosaa-commits/h2h
```

It then also works in the VS Code extension and the desktop app on the same computer.

| Type | To |
| --- | --- |
| `/h2h` | Change what other people see about you |
| `/h2h hello` | Look for someone right now |
| `/h2h pause`, `/h2h resume` | Stop or restart the offers |
| `/h2h delete` | Erase your nickname, stars and ratings |

h2h offers a chat once Claude itself has been working for 15 seconds. A command that Claude leaves running in the background does not count, because Claude has already answered. You can always type `/h2h hello`.

## What leaves your computer

- A random nickname, up to three technologies from [a fixed public list](hooks/filter.js), and a place if you typed one
- The messages you send, your ratings, stars and reports

Your prompts, Claude's answers, your code and your file names are never sent. To suggest a stack, h2h checks which well-known files exist (such as `go.mod`) and which well-known packages `package.json` lists. That happens on your computer.

Messages that look like links, keys, email addresses, file paths or code are stopped, on your computer and again on the server. This catches accidents. It cannot catch a secret typed in plain words.

Messages are deleted 15 minutes after a chat, or up to an hour later if the server goes quiet. If someone reports the chat, the last 20 messages are kept for review.

## Try it with two windows

```
npm run server                       # the matching server, on your computer
npm run friend                       # you, as the second human, in another terminal
claude --plugin-dir .                # Claude Code with h2h
```

In Claude Code, open `/plugin`, choose h2h, then **Configure options**, and set the server to `http://127.0.0.1:8787`.

## Run your own server

`server/server.js` needs only Node 20 or later and no packages. To host it on Vercel, import this repository, then add **Redis** or **Upstash for Redis** under Storage and redeploy. Until then the server answers "not open yet".

## How it is built

| Folder | What |
| --- | --- |
| `hooks/` | The plugin. `register.js` reacts to Claude Code, `view.js` draws |
| `server/` | Matching, chats, stars and reports. `relay.js` holds all the rules |
| `api/` | The same server as a Vercel function |
| `public/` | The website |

Run the tests with `npm test`. New questions are welcome in [`hooks/questions.js`](hooks/questions.js), as long as they are your own words.

## Credits

The idea of starting with a big question comes from *The Book of Questions* by Gregory Stock (Workman Publishing), a lovely book to own. h2h's questions are its own, and the book, its author and its publisher are not connected to h2h.

h2h is an independent project. It is not made or endorsed by Anthropic. MIT licence.
