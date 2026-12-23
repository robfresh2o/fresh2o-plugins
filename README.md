# fresh2o-plugins

Claude Code plugins I've built for my own work and decided to share. Each one installs on its own.

## Install

Add the marketplace once:

```bash
claude plugin marketplace add robfresh2o/fresh2o-plugins
```

Then install the plugins you want:

```bash
claude plugin install needs-you@fresh2o-plugins
```

## Plugins

### needs-you


https://github.com/user-attachments/assets/dc29b0c6-68a3-48ad-90cb-7b5c6df6fb8b


When Claude needs something from you, such as a decision, an approval or a command only you can run, it opens its reply with a `**Needs you**` line. This plugin finds that line and keeps the section under it just above the prompt box, with a small Claude creature hopping beside it, until you have dealt with it.

**Answering.** Each bullet in the section is answered on its own:

- A question with its choices as a numbered list under it gets a button per choice. Add `(recommended)` after a choice to make it the primary button. When a choice is longer than 40 characters, the choices stay listed as text and the buttons show their numbers.
- **Something else** puts the question in the prompt box for you to answer in words. **Explain** asks Claude to say more and leaves the question open.
- Something for you to do gets a **Done** button, with its steps listed above it. Steps under a line that ends in "?" are told from choices by how they start ("Go to…", "Click…").

If one question is open, a press sends your answer. If several are, from this reply or earlier ones, your presses collect: send the ones you have made and come back to the rest, or type a message and they go with it. **Accept all recommended** answers every question with choices at once.

**Staying open.** An ask stays open until you answer it, dismiss it or type a message of your own. A background task, another session or the desktop app's pull request monitor doesn't close it, and a new ask only replaces it when it asks the same thing. When the wording is the same the plugin sees that itself. When it isn't, it has Claude Sonnet compare the new ask with the ones still open, so that you don't come back to four versions of one question. The question that is left has a button that brings back the ones it replaced. If Sonnet can't be asked, or isn't sure, both stay and you can dismiss one. Up to eight replies' asks are kept, and after that the oldest goes. If your message closed something you still wanted, press **Reopen**. Open asks are saved with the conversation, so they are still there when you resume it.

**Above the prompt.** Open questions show one at a time, so there is rarely anything to scroll. A press picks an answer and goes on to the next question without one. **Back** and **Next** turn between them. A question that comes with a lot of context is cut to how it opens and what it asks, and **More** shows all of it. **Dismiss** takes away the question shown, and **Hide** folds them all to one line.

**In the reply.** While a section is open, the reply holds one line in its place. Once it is settled the section is back in full, with **Reopen** under it. In VS Code and the mobile apps the reply keeps the whole box and its buttons, since the rows above the prompt may be out of sight there. **Dismiss** in that box takes away all of it.

**The sidebar.** The desktop app marks a session as waiting for you when a reply ends with a question, and a Needs you section opens the reply. So the plugin adds a short instruction to the system prompt that has Claude end those replies with the line `Over to you?`, and hides that line when it draws the reply. You will still see it in a copied or exported transcript. The app takes the mark off by itself only for a message you type, so once you have answered or dismissed the last open question with a button, the plugin marks the session as completed for you. If Claude was still working when you pressed, it does that after the turn your answer starts, which also clears the dot that says the session has finished.

The plugin makes one kind of model call: a short one to Sonnet when a reply asks something while an earlier ask is still open. It counts towards your usage. For it to do anything, Claude has to write the section, so add something like this to your `~/.claude/CLAUDE.md`:

```markdown
If anything needs me (a decision, an approval, something only I can do), open the reply
with `**Needs you**` on a line of its own, before anything else. Under it, one bullet per
thing you need. A decision is at most one sentence of context, then the question, ending in
`?`. Under it go its choices as a numbered list, each a short label, with `(recommended)`
after the one you recommend. An action says what to do and includes everything needed to do
it, such as the exact command or the steps. Put the reasoning, and what each choice means,
after the section. Leave the line out when nothing needs me.
```

needs-you uses Claude Code's plugin hooks to draw inside the session. Version 2 was built on Claude Code 2.1.354 for the desktop app's Code tab. An older Claude Code that can't save an ask with the conversation forgets it when the session restarts. It has not been tested in the terminal.

## A note on trust

A plugin runs with the same access to your files and processes as Claude Code. Read the code of any plugin before you install it, including these.

## License

MIT
