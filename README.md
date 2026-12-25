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

**What the box holds.** All of a question: its title, the background, any list, table, link or command, and the question itself. You often come back to a session long after the chat has moved on, so the plugin adds an instruction to the system prompt that has Claude write each question to be answered from the box alone, in about 40 to 90 words. A longer one scrolls.

**Answering.** Each bullet in the section is answered on its own:

- A question with its choices as a numbered list under it gets a button per choice. Add `(recommended)` after a choice to make it the primary button. When a choice is longer than 40 characters, the choices stay listed as text and the buttons show their numbers.
- Something for you to do gets a **Done** button, under its steps. Steps under a line that ends in "?" are told from choices by how they start ("Go to…", "Click…").
- For any other answer, or to ask about it, type in the prompt box as usual. Claude is told which question was showing.

If one question is open, a press sends your answer. If several are, from this reply or earlier ones, a press picks an answer and goes on to the next question, and the last one sends them all. **Send 1 of 3** sends what you have picked so far, and so does typing a message.

**Staying open.** A question stays until you answer it or dismiss it. A background task, another session or the desktop app's pull request monitor doesn't close it. When you type a message, Claude Sonnet reads it beside the open questions and closes the ones it answers, so "how's it going?" closes nothing. The box says what it closed, and **Reopen** brings it back. If Sonnet can't be asked, or isn't sure, the question stays and you can dismiss it.

**Asked again.** When the wording is the same, the new question takes the place of the old one. When it isn't, the plugin has Sonnet compare the new question with the ones still open. A new version you could answer from by itself takes over. A reminder that says nothing new goes, so the full version you already have stays. If it says something new but leaves out what the earlier one told you, or Sonnet can't be asked, you get both. Up to eight replies' questions are kept, and after that the oldest goes. They are saved with the conversation, so they are still there when you resume it.

**Above the prompt.** Questions show one at a time. **Back** and **Next** turn between them, **Dismiss** takes away the one shown, and **Hide** folds them all to one line.

**In the chat.** While a section is open, the reply holds one line in its place, with the question's title. Once you have answered it, the whole section is there as a record, with **Reopen** under it, and **Hide** folds it to a line again. One you dismissed, or that was asked again since, stays a line, and **Show** opens it. In VS Code and the mobile apps the reply keeps the whole box and its buttons while it is open, since the rows above the prompt may be out of sight there. **Dismiss** in that box takes away all of it.

**The sidebar.** The desktop app marks a session as waiting for you when a reply ends with a question, and a Needs you section opens the reply. So the same instruction has Claude end those replies with the line `Over to you?`, and hides that line when it draws the reply. You will still see it in a copied or exported transcript. The app takes the mark off by itself only for a message you type, so once you have answered or dismissed the last open question with a button, the plugin marks the session as completed for you. If Claude was still working when you pressed, it does that after the turn your answer starts, which also clears the dot that says the session has finished.

The plugin makes two kinds of model call, both short and both to Sonnet: one when a reply asks something while an earlier question is still open, and one when you type a message while a question is open. They count towards your usage.

For it to do anything, Claude has to write the section. The plugin tells it how, and you say when, with something like this in your `~/.claude/CLAUDE.md`:

```markdown
If anything needs me (a decision, an approval, something only I can do), open the reply
with `**Needs you**` on a line of its own, before anything else. Under it, one bullet per
thing you need, holding everything I need to answer it without reading the rest of the
chat. A decision ends in a question with its choices as a numbered list, and
`(recommended)` after the one you recommend. An action gives the exact command or steps.
Leave the line out when nothing needs me.
```

needs-you uses Claude Code's plugin hooks to draw inside the session. Version 3 was built on Claude Code 2.1.358 for the desktop app's Code tab. An older Claude Code that can't save an ask with the conversation forgets it when the session restarts. It has not been tested in the terminal.

## A note on trust

A plugin runs with the same access to your files and processes as Claude Code. Read the code of any plugin before you install it, including these.

## License

MIT
