/**
 * Reading a reply: where its Needs you section is, and what the section asks.
 *
 * There is no model call anywhere in this. The marker is plain text, and `isMarker` is the rule
 * the Claude Deck plugin uses to decide when the Status key hops (`isMarkerLine` in
 * `plugin/src/stop-intent.ts` in robfresh2o/Stream-Deck), copied line for line, and so is
 * `inlineAsk` (`inlineAsk` there), so the box and the key agree. Change one and change the other.
 */

/**
 * The line a reply that needs Rob ends on. The desktop app marks a session as waiting when the
 * last lines of its reply hold a "?", and the section sits at the top, so without this line most
 * asks leave the sidebar unmarked. `register.tsx` asks Claude for it and hides it.
 */
export const CLOSER = 'Over to you?'

/** The reply without its closing line. */
export function withoutCloser(text: string): string {
  return text.replace(/(^|\n)[ \t]*(\*\*|__|\*|_)?over to you\?\2[ \t]*\s*$/i, '').trimEnd()
}

/**
 * Whether a line is the marker: once trimmed, with a heading's one to six `#` and the space after
 * them, the `**` or `__` around it, and one colon (inside the bold or after it) taken off, it is
 * "needs you" in any case. A sentence that merely contains the words is not. A quoted or
 * inline-code mention never is either, because neither the `>` nor the backticks come off.
 */
export function isMarker(line: string): boolean {
  let text = line.trim().replace(/^#{1,6}\s+/, '').trim()
  let droppedColon = false
  if (text.endsWith(':')) {
    text = text.slice(0, -1).trim()
    droppedColon = true
  }
  for (const wrap of ['**', '__']) {
    if (text.length > 2 * wrap.length && text.startsWith(wrap) && text.endsWith(wrap)) {
      text = text.slice(wrap.length, -wrap.length).trim()
      break
    }
  }
  if (!droppedColon && text.endsWith(':')) {
    text = text.slice(0, -1).trim()
  }
  return text.toLowerCase() === 'needs you'
}

/**
 * The ask written on the marker's own line, when the marker opens the line in bold with a colon:
 * `**Needs you**: approve the wording` or `**Needs you:** approve the wording`. Null otherwise, so
 * a sentence that only mentions the words ("This **needs you** to approve") never counts.
 */
function inlineAsk(line: string): string | null {
  const found = /^(?:#{1,6}\s+)?(\*\*|__)\s*needs you\s*(?::\s*\1|\1\s*:)\s*([^\s:].*)$/i.exec(line.trim())
  return found?.[2] ?? null
}

export type Split = { before: string; section: string; after: string }

/** The character a code fence on this line is made of, if it is one. */
const fenceOf = (line: string) => /^\s*(`{3,}|~{3,})/.exec(line)?.[1]?.[0]

const LIST_OR_INDENT = /^(\s*([-*+]|\d+[.)])\s|\s{2,}\S|\s*>|\s*(`{3,}|~{3,}))/
const BREAK = /^(#{1,6}\s|(-{3,}|\*{3,}|_{3,})\s*$)/

/**
 * The reply cut into what comes before the marker, the section it opens, and the rest.
 *
 * The section is the first paragraph after the marker, then every following paragraph that is
 * a list item, indented, quoted or a fenced block, which is how the asks are written: a command
 * an action needs, written after its lead-in, stays in the box. A heading, a rule written
 * without spaces (`---`, `***`, `___`) or an ordinary paragraph ends it. A fenced block is taken
 * whole, blank lines and all, so a command block after the marker stays in one piece. Lines inside fenced code never count as the marker.
 * When the ask starts on the marker's own line (`inlineAsk`), that text opens the section.
 */
export function split(text: string): Split | null {
  const lines = text.split(/\r?\n/)
  const line = (i: number): string => lines[i] ?? ''
  let fence: string | undefined
  let at = -1
  for (let i = 0; i < lines.length; i++) {
    const opens = fenceOf(line(i))
    if (fence === undefined) {
      if (opens !== undefined) fence = opens
      else if (isMarker(line(i)) || inlineAsk(line(i)) !== null) {
        at = i
        break
      }
    } else if (opens === fence) {
      fence = undefined
    }
  }
  if (at < 0) return null
  const ask = inlineAsk(line(at))
  if (ask !== null) lines[at] = ask
  const start = ask === null ? at + 1 : at

  let end = start
  let isFirst = true
  while (end < lines.length) {
    let next = end
    while (next < lines.length && line(next).trim() === '') next++
    if (next >= lines.length || BREAK.test(line(next))) break
    if (!isFirst && !LIST_OR_INDENT.test(line(next))) break
    // Take the paragraph, and any list item that runs on without a blank line. A fence opened in
    // it runs to its close, or to the end of the reply if it never closes.
    end = next
    let open: string | undefined
    while (end < lines.length && (open !== undefined || line(end).trim() !== '')) {
      if (open === undefined && end > next && BREAK.test(line(end))) break
      const marks = fenceOf(line(end))
      if (open === undefined) open = marks
      else if (marks === open) open = undefined
      end++
    }
    isFirst = false
  }

  return {
    before: lines.slice(0, at).join('\n').trim(),
    section: lines.slice(start, end).join('\n').trim(),
    after: lines.slice(end).join('\n').trim(),
  }
}

/**
 * One thing the section asks of Rob. With choices it is a decision; without, it is a question to
 * answer in words when it ends in "?", and otherwise something for him to do.
 */
export type Item = { text: string; question: string; choices: Choice[]; note: string; kind: 'decision' | 'question' | 'action' }
export type Choice = { number: string; label: string; answer: string; isRecommended: boolean }

const TOP_BULLET = /^[-*+]\s+/
const CHOICE = /^\s*(\d+)[.)]\s+(.*)$/
const RECOMMENDED = /\s*(\*\*|__|\*|_)?\(recommended\)\1?\s*/i

/**
 * A "?" that ends a sentence: followed, past any closing bold, code, bracket or quote, by a space
 * or the end. The "?" of a URL query runs on into the query, so it never counts.
 */
const ENDS_QUESTION = /\?[*_`)"']*(\s|$)/

/**
 * Steps to follow under a line that asks something ("Is anyone on the list who shouldn't be?"), which are
 * not its answers: the first starts as an instruction for an app does, and so does another. A question that
 * offers something ("Which…", "Shall I…") has answers under it whatever they start with, and so has
 * one with a recommendation.
 */
const FIRST_STEP = /^[*_"'`]*(go to|open|click|tap|press)\b/i
const LATER_STEP = /^[*_"'`]*(click|tap|press|type|select|scroll|paste|look|check|find|choose|enter)\b/i
const OFFERS = /\b(which|what|how|should|shall|would|want|prefer)\b/i

function areSteps(question: string, lines: string[]): boolean {
  const [first = '', ...rest] = lines
  return !OFFERS.test(question) && !lines.some(line => /\(recommended/i.test(line)) && FIRST_STEP.test(first) && rest.some(line => LATER_STEP.test(line))
}

/** A question put about each line of a list, whose lines are therefore not its answers. */
const ABOUT_EACH = /\b(each|any|all) of (these|those|them|the)\b|\bfor each\b/i

/**
 * The longest choice drawn on its own button. A decision with a longer choice lists its choices
 * as text and numbers its buttons, so no button runs past the box.
 */
const LONGEST_LABEL = 40

/** Whether the decision's buttons carry numbers, its choices listed as text above them. */
export function isNumbered(item: Item): boolean {
  return item.choices.some(choice => choice.label.length > LONGEST_LABEL)
}

/** Whether an item asks something. Steps can come under a question, which takes an answer in words as well as Done. */
export function isAsking(item: Item): boolean {
  return ENDS_QUESTION.test(item.question)
}

const indentOf = (line: string) => (/^\s*/.exec(line)?.[0] ?? '').length

/** What a block of the section is when it is not a decision, as it was written. */
function plainItem(block: string[]): Item {
  const text = block.join('\n').trim()
  const lead = text.replace(TOP_BULLET, '').split(/\n\s*\n|\n\s*(?:[-*+]|\d+[.)])\s/)[0] ?? ''
  const question = lead.replace(/\s+/g, ' ').trim()
  return { text, question, choices: [], note: '', kind: /\?[*_`)"']*$/.test(question) ? 'question' : 'action' }
}

/**
 * One bullet, or a section with no bullets, as an item. It is a decision when it asks a direct
 * question with a numbered list of two or more one-line choices under it, and optionally a note
 * under those. Rob's CLAUDE.md writes decisions that way, with `(recommended)` after the
 * recommended choice.
 */
function itemOf(block: string[]): Item {
  const plain = plainItem(block)
  const firstChoice = block.findIndex(line => CHOICE.test(line))
  if (firstChoice < 1) return plain
  // Choices are the numbered lines at the first choice's indent, with only blank lines between
  // them. A choice with lines of its own under it is more than a button can carry, so the bullet
  // draws as text instead. After the last choice and a blank line, lines no deeper than the
  // choices are a note, drawn under the buttons. Without the blank line Markdown reads them as
  // more of the last choice, so they count as the choice's own lines.
  const indent = indentOf(block[firstChoice] ?? '')
  const isChoice = (line: string) => CHOICE.test(line) && indentOf(line) === indent
  let lastChoice = firstChoice
  block.forEach((line, i) => {
    if (isChoice(line)) lastChoice = i
  })
  const list = block.slice(firstChoice, lastChoice + 1)
  if (list.some(line => line.trim() !== '' && !isChoice(line))) return plain
  const tail = block.slice(lastChoice + 1)
  const noteAt = tail.findIndex(line => line.trim() !== '')
  if (noteAt === 0) return plain
  const note = noteAt === -1 ? [] : tail.slice(noteAt)
  if (note.some(line => line.trim() !== '' && indentOf(line) > indent)) return plain
  const question = block.slice(0, firstChoice).join(' ').replace(TOP_BULLET, '').replace(/\s+/g, ' ').trim()
  // A decision asks a direct question, as Rob's CLAUDE.md has it: a sentence of its text ends
  // in "?", though context may follow it. An action with numbered steps is the same shape
  // without the question, and its steps are not answers. A lead-in ending in ":" introduces
  // steps, whatever it asked on the way. A "?" in a URL does not count.
  const isQuestion = ENDS_QUESTION.test(question) && !question.replace(/[*_`\s]+$/, '').endsWith(':')
  if (!isQuestion) return plain
  if (areSteps(question, list.filter(isChoice).map(line => CHOICE.exec(line)?.[2] ?? ''))) return { ...plain, kind: 'action' }
  const choices = list.filter(isChoice).map(line => {
    // The reply carries the choice as written, so code and links reach Claude intact. A button
    // draws plain text, so its face loses the backticks around code, the bold and a link's
    // address, never what is inside the code.
    const found = CHOICE.exec(line)
    const answer = (found?.[2] ?? '').replace(RECOMMENDED, ' ').replace(/\s+/g, ' ').trim()
    return {
      number: found?.[1] ?? '',
      label: answer.replace(/`([^`]*)`|\*\*(.+?)\*\*|\[([^\]]+)\]\([^)]*\)/g, (_, code, bold, link) => code ?? bold ?? link),
      answer,
      isRecommended: RECOMMENDED.test(line),
    }
  })
  if (choices.length < 2) return plain
  // A list at the margin is not tied to the question by its indent, and may be what the question
  // is about. A recommendation says it is a list of choices.
  if (indent === 0 && (ABOUT_EACH.test(question) || !choices.some(choice => choice.isRecommended))) return plain
  return {
    text: plain.text,
    question,
    choices,
    note: note.map(line => line.slice(Math.min(indent, indentOf(line)))).join('\n').trim(),
    kind: 'decision',
  }
}

/**
 * What the section asks, in order: each top-level bullet is an item, after any lead-in line. A
 * section with no bullets is one item.
 */
export function readSection(section: string): { intro: string; items: Item[] } {
  const lines = section.split('\n')
  const first = lines.findIndex(line => TOP_BULLET.test(line))
  if (first === -1) return { intro: '', items: section === '' ? [] : [itemOf(lines)] }
  const intro = lines.slice(0, first)
  // Bullets under a numbered list or a fenced block belong to it, and are not items.
  if (intro.some(line => CHOICE.test(line) || fenceOf(line) !== undefined)) return { intro: '', items: [plainItem(lines)] }
  const blocks: string[][] = []
  let fence: string | undefined
  for (const line of lines.slice(first)) {
    if (fence === undefined && TOP_BULLET.test(line)) blocks.push([line])
    else blocks[blocks.length - 1]?.push(line)
    const marks = fenceOf(line)
    if (fence === undefined) fence = marks
    else if (marks === fence) fence = undefined
  }
  return { intro: intro.join('\n').trim(), items: blocks.map(itemOf) }
}

/** How Claude opens a question it asks again: `Still open:`, or `Still open from my last message:`. */
const STILL_OPEN = /^[*_\s]*still open\b[^:.?]*[:.][*_\s]*/i

/** An item as it reads, whatever its spacing, capitals and emphasis, and whichever choice is recommended. */
const wordingOf = (item: Item) =>
  [(item.kind === 'decision' ? item.question : item.text.replace(TOP_BULLET, '')).replace(STILL_OPEN, ''), ...item.choices.map(choice => choice.answer)]
    .join('\n')
    .replace(/[*_]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

/**
 * Whether two items ask the same thing. Only the same wording counts, choices included, because two
 * different asks can be nearly the same words, and taking one for the other loses an ask. A
 * repeat this misses is a box to dismiss.
 */
export function isSame(a: Item, b: Item): boolean {
  return wordingOf(a) === wordingOf(b)
}

/** A question longer than this is cut to the sentences that ask, where there is room for one only. */
const LONGEST_QUESTION = 240

/** Text on one line without its markup: bold, backticks and a link's address go. */
function plainly(text: string): string {
  const bare = text.replace(/`([^`]*)`|\*\*(.+?)\*\*|\[([^\]]+)\]\([^)]*\)/g, (_, code, bold, link) => code ?? plainly(bold ?? link))
  return bare.replace(/\s+/g, ' ').trim()
}

/**
 * An item in a few plain words, for where there is little room: no markup, no code block, and where a
 * question comes with a lot of context, how it opens and then the sentences that ask it. The opening says
 * what it is about, without which "Which should it say?" means nothing. It gives way to the question where
 * there are only so many lines of so many columns.
 */
export function briefly(item: Item, columns = Infinity, lines = 1): string {
  const text = plainly(item.question.replace(/\s*(`{3,}|~{3,}).*$/, ''))
  const isFitting = (one: string) => one.length <= LONGEST_QUESTION && linesOf(one, columns) <= lines
  if (isFitting(text)) return text
  const sentences = text.split(/(?<=[.!?]["')]*)\s+/)
  const first = sentences.findIndex(sentence => ENDS_QUESTION.test(sentence))
  if (first === -1) return text
  const asking = sentences.filter(sentence => ENDS_QUESTION.test(sentence)).join(' ')
  // As many of the sentences ahead of it as fit, or as many words of the first.
  const context = sentences.slice(0, first)
  const words = (context[0] ?? '').split(' ')
  const openings = [...context.map((_, i) => context.slice(0, context.length - i)), ...words.slice(1).map((_, i) => words.slice(0, words.length - 1 - i))]
  const opening = openings.map(parts => `${parts.join(' ')} … ${asking}`).find(isFitting)
  return opening ?? asking
}

/**
 * The lines of a list under an item that isn't a decision, such as the steps of something to do, in plain
 * words. A step wrapped onto another line is one, and what is nested under it is left out.
 */
export function listIn(item: Item): string[] {
  if (item.kind === 'decision' || /^\s*(`{3,}|~{3,})/m.test(item.text)) return []
  const isListed = (line: string) => /^\s*([-*+]|\d+[.)])\s/.test(line)
  const lines = item.text.split('\n').slice(1)
  const indent = Math.min(...lines.filter(isListed).map(indentOf))
  const list: string[] = []
  let isRunningOn = false
  for (const line of lines) {
    if (isListed(line)) {
      isRunningOn = indentOf(line) === indent
      if (isRunningOn) list.push(line.trim().replace(TOP_BULLET, '• '))
    } else if (line.trim() === '') isRunningOn = false
    else if (isRunningOn) list.push(`${list.pop()} ${line.trim()}`)
  }
  return list.map(plainly)
}

/** A choice on a line of its own, where long choices are listed beside numbered buttons. */
export function choiceLine(choice: Choice): string {
  return `${choice.number}. ${choice.label}${choice.isRecommended ? ' (recommended)' : ''}`
}

/** How many lines the text takes, broken between words. */
function linesOf(text: string, columns: number): number {
  let lines = 1
  let used = 0
  for (const word of text.split(' ')) {
    if (used > 0 && used + 1 + word.length > columns) {
      lines++
      used = 0
    }
    used += (used > 0 ? 1 : 0) + word.length
    lines += Math.ceil(used / columns) - 1
    used = used > columns ? used % columns || columns : used
  }
  return lines
}

/**
 * Whether `briefly`, on `lines` lines and with a line to each choice, leaves some of the item out: its
 * section's lead-in, a link's address and a note count too.
 */
export function isCut(intro: string, item: Item, columns: number, lines: number): boolean {
  const whole = item.kind === 'decision' ? item.question : item.text.replace(TOP_BULLET, '')
  const brief = briefly(item, columns, lines)
  const isChoiceCut = isNumbered(item) && item.choices.some(choice => choiceLine(choice).length > columns)
  const hasLink = /\]\([^)]*\)/.test([whole, ...item.choices.map(choice => choice.answer)].join(' '))
  return intro !== '' || brief !== plainly(whole) || hasLink || linesOf(brief, columns) > lines || item.note !== '' || isChoiceCut
}

/** An item as Markdown, whole but for its note. */
export function wholly(item: Item): string {
  if (item.kind !== 'decision') return item.text
  const isListed = isNumbered(item) || item.choices.some(choice => /\]\([^)]*\)/.test(choice.answer))
  const choices = isListed ? item.choices.map(choice => `\n  ${choice.number}. ${choice.answer}${choice.isRecommended ? ' (recommended)' : ''}`) : []
  return `- ${item.question}${choices.join('')}`
}
