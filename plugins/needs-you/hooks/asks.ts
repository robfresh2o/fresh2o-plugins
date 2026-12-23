/** What is still open, kept with the conversation, and the changes made to it. */

import type { Ask, Asks, Replaced } from '../types'
import { isSame, readSection } from './section'
import type { Item } from './section'

/** Markdown's own limit per element. A reply with a longer part is left to the engine. */
export const MARKDOWN_LIMIT = 10000

export const NONE: Asks = { open: [], closed: [], isFolded: false }

/** An answer to one item: its place in the section, and the choice pressed (0 for Done). */
export type Answer = { item: number; choice: number }

/** The asks turned to this question above the prompt, or to the first with no pick. */
export function turnTo(asks: Asks, at: Asks['at']): Asks {
  const { at: _, ...rest } = asks
  return at === undefined ? rest : { ...rest, at }
}

/** The most asks kept open at once. The oldest go first. */
const MOST_OPEN = 8

/** Whether an item still waits for Rob. One whose answer is on its way does not. */
export function isOpen(ask: Ask, item: number): boolean {
  return !ask.done.includes(item) && !ask.sending.includes(item)
}

/** The places of the items still waiting for Rob. */
export function openItems(ask: Ask): number[] {
  return readSection(ask.section).items.flatMap((_, i) => (isOpen(ask, i) ? [i] : []))
}

/** Those of the asks with something still waiting for Rob. */
export function live(asks: Ask[]): Ask[] {
  return asks.filter(ask => openItems(ask).length > 0)
}

/** The picks waiting to be sent, in the order they are asked. */
export function picksIn(ask: Ask): Answer[] {
  return Object.entries(ask.picks)
    .map(([item, choice]) => ({ item: Number(item), choice }))
    .filter(({ item }) => isOpen(ask, item))
    .sort((a, b) => a.item - b.item)
}

/** The decisions of an ask still waiting for Rob. */
export function decisionsIn(ask: Ask): number[] {
  const { items } = readSection(ask.section)
  return openItems(ask).filter(place => items[place]?.kind === 'decision')
}

/** An answer to each decision: his own pick where he has made one, and the recommended choice for the rest, or -1. */
export function recommendedIn(ask: Ask): Answer[] {
  const { items } = readSection(ask.section)
  return decisionsIn(ask).map(item => ({
    item,
    choice: ask.picks[String(item)] ?? items[item]?.choices.findIndex(choice => choice.isRecommended) ?? -1,
  }))
}

/**
 * The asks with these items of one moved on: `sending` as an answer leaves, then `done` once Claude
 * has it, or `open` if it was refused, with the pick still made. Each move touches only its own
 * items, so whatever else changed while the answer waited stands. A question moves in every box that
 * asks it, since Claude may have asked it again while the answer waited. An ask with every item
 * done goes.
 */
export function move(asks: Asks, section: string, items: number[], to: 'sending' | 'done' | 'open'): Asks {
  const wanted = readSection(section).items.filter((_, i) => items.includes(i))
  const moved = (ask: Ask): Ask => {
    const places = readSection(ask.section).items.flatMap((item, i) => (wanted.some(one => isSame(one, item)) ? [i] : []))
    if (places.length === 0) return ask
    const sending = ask.sending.filter(item => !places.includes(item))
    if (to === 'open') return { ...ask, sending }
    if (to === 'sending') return { ...ask, sending: [...sending, ...places] }
    return { ...ask, sending, done: [...ask.done.filter(item => !places.includes(item)), ...places] }
  }
  // What a settled item replaced is settled with it, and so is the same question where another replaced it.
  const kept = (ask: Ask): Ask => {
    if (to !== 'done' || ask.replaced === undefined) return ask
    const isWanted = ({ section, item }: Replaced) => wanted.some(one => isSame(one, readSection(section).items[item] ?? one))
    return withReplacedAs(ask, ask.replaced.filter(one => !ask.done.includes(one.by) && !isWanted(one)))
  }
  const isLeft = (ask: Ask) => ask.done.length < readSection(ask.section).items.length
  return { ...asks, open: asks.open.map(moved).map(kept).filter(isLeft), closed: asks.closed.map(moved).map(kept).filter(isLeft) }
}

/**
 * The asks once a reply has put a new one. Whatever the new one asks again is done in the older
 * asks. If its answer is on its way, it is so in the new one.
 */
export function withAsk(asks: Asks, section: string): Asks {
  const fresh = readSection(section).items
  const others = { ...asks, open: asks.open.filter(ask => ask.section !== section) }
  const older = others.open.reduce((now, ask) => {
    const again = readSection(ask.section).items.flatMap((item, i) => (fresh.some(one => isSame(one, item)) ? [i] : []))
    return move(now, ask.section, again, 'done')
  }, others)
  const waiting = fresh.flatMap((item, place) =>
    asks.open.flatMap(ask =>
      readSection(ask.section).items.flatMap((one, i) => (ask.sending.includes(i) && isSame(one, item) ? [{ place, choice: ask.picks[String(i)] }] : [])),
    ),
  )
  // What an item had replaced goes on to the one that asks it again.
  const replaced = asks.open.flatMap(ask => {
    const { items } = readSection(ask.section)
    return (ask.replaced ?? []).flatMap(one => {
      const item = items[one.by]
      const by = item === undefined ? -1 : fresh.findIndex(other => isSame(other, item))
      return by === -1 ? [] : [{ ...one, by }]
    })
  })
  const ask: Ask = {
    section,
    done: [],
    sending: [...new Set(waiting.map(({ place }) => place))],
    picks: Object.fromEntries(waiting.flatMap(({ place, choice }) => (choice === undefined ? [] : [[String(place), choice]]))),
    explaining: [],
    ...(replaced.length > 0 ? { replaced } : {}),
  }
  // What he has turned to stays, since he may be reading it above the prompt as the reply lands.
  return {
    ...older,
    open: [...older.open.map(one => ({ ...one, explaining: [] })), ask].slice(-MOST_OPEN),
    closed: [],
    isFolded: false,
  }
}

/** An item still waiting for Rob, with what the model is told of it. */
export type Waiting = { section: string; item: number; text: string }

function waitingIn(ask: Ask): Waiting[] {
  const { intro, items } = readSection(ask.section)
  return openItems(ask).map(item => ({ section: ask.section, item, text: [intro, items[item]?.text ?? ''].filter(part => part !== '').join('\n') }))
}

/** What a new section asks, while it waits. */
export function freshIn(asks: Asks, section: string): Waiting[] {
  return asks.open.filter(ask => ask.section === section).flatMap(waitingIn)
}

/** What a new section may be asking again. A pick is an answer half given, so those stay whatever the section says. */
export function earlierThan(asks: Asks, section: string): Waiting[] {
  const at = asks.open.findIndex(ask => ask.section === section)
  return asks.open.slice(0, Math.max(0, at)).flatMap(ask => waitingIn(ask).filter(({ item }) => ask.picks[String(item)] === undefined))
}

/** The most text kept of what was replaced. The engine keeps a value of 100,000 characters at most. */
const MOST_REPLACED = 10000

/** The asks with only the newest of what they replaced, as far as there is room. */
function trimmed(asks: Asks): Asks {
  let left = MOST_REPLACED
  const trim = (ask: Ask): Ask => {
    if (ask.replaced === undefined) return ask
    const kept = [...ask.replaced].reverse().filter(({ section }) => (left -= section.length) >= 0).reverse()
    return withReplacedAs(ask, kept)
  }
  return { ...asks, open: [...asks.open].reverse().map(trim).reverse() }
}

function withReplacedAs({ replaced: _, ...ask }: Ask, replaced: Replaced[]): Ask {
  return replaced.length === 0 ? ask : { ...ask, replaced }
}

/** What an item replaced. */
export function replacedBy(ask: Ask, item: number): Replaced[] {
  return (ask.replaced ?? []).filter(({ by }) => by === item)
}

/**
 * The asks once these earlier items are known to be asked again, each by one item of the section. They go,
 * and that item keeps their places, with those they had replaced themselves, so that Rob can have them back.
 * Only what still waits counts, on both sides, since he may have dealt with either meanwhile. Null when
 * nothing is left to do.
 */
export function withReplaced(asks: Asks, section: string, repeats: Replaced[]): Asks | null {
  const fresh = freshIn(asks, section)
  const earlier = earlierThan(asks, section)
  const still = repeats.filter(one => fresh.some(({ item }) => item === one.by) && earlier.some(({ section, item }) => section === one.section && item === one.item))
  if (still.length === 0) return null
  const replaced = still.flatMap(one => {
    const ask = asks.open.find(ask => ask.section === one.section)
    return [...(ask === undefined ? [] : replacedBy(ask, one.item)).map(older => ({ ...older, by: one.by })), one]
  })
  const settled = still.reduce((now, one) => move(now, one.section, [one.item], 'done'), asks)
  return trimmed({
    ...settled,
    open: settled.open.map(ask => (ask.section === section ? withReplacedAs(ask, [...(ask.replaced ?? []), ...replaced.filter(one => one.section !== section)]) : ask)),
  })
}

/** The asks with everything this item replaced open again, ahead of the rest. */
export function withReplacedBack(asks: Asks, section: string, by: number): Asks | null {
  const from = asks.open.find(ask => ask.section === section)
  const back = from === undefined ? [] : replacedBy(from, by)
  if (back.length === 0) return null
  const itemsOf = (one: string) => back.filter(({ section }) => section === one).map(({ item }) => item)
  const open = asks.open.map((ask): Ask => ({
    ...(ask === from ? withReplacedAs(ask, (ask.replaced ?? []).filter(one => one.by !== by)) : ask),
    done: ask.done.filter(item => !itemsOf(ask.section).includes(item)),
  }))
  const gone = [...new Set(back.map(({ section }) => section))].filter(one => !asks.open.some(ask => ask.section === one))
  const again = gone.map((one): Ask => ({
    section: one,
    done: readSection(one).items.flatMap((_, i) => (itemsOf(one).includes(i) ? [] : [i])),
    sending: [],
    picks: {},
    explaining: [],
  }))
  return { ...asks, open: [...again, ...open] }
}

/**
 * The asks with nothing on its way, as they are when nothing is left running that would end the wait:
 * the plugin has just loaded, or the engine has put back a value kept with the conversation.
 */
export function atRest(asks: Asks): Asks {
  const rested = (ask: Ask): Ask => ({ ...ask, sending: [], explaining: [] })
  return { ...asks, open: asks.open.map(rested), closed: asks.closed.map(rested) }
}

/** What answers send as Rob's reply: each question, then the choice he made. */
export function answersFor(section: string, answers: Answer[]): string {
  const { items } = readSection(section)
  return answers
    .flatMap(({ item: place, choice }) => {
      const item = items[place]
      if (item === undefined) return []
      return [`${item.question}\n${item.kind === 'decision' ? (item.choices[choice]?.answer ?? '') : 'Done'}`]
    })
    .join('\n\n')
}

/** The items of one ask that a message settles. */
export type Settled = { section: string; items: number[] }

/**
 * What a message Rob typed becomes, and the items it settles: the picks he has made, which go with
 * it, and any question it quotes. With neither, it is taken as his answer to everything.
 */
export function withMessage(asks: Asks, typed: string): { text: string; settles: Settled[]; isForAll: boolean } {
  const flat = typed.replace(/\s+/g, ' ')
  const answers: string[] = []
  const settles: Settled[] = []
  const isQuoted = (item: Item | undefined) => item !== undefined && item.question !== '' && flat.includes(item.question)
  const isNow = (ask: Ask, place: number) => isQuoted(readSection(ask.section).items[place])
  // He may be answering a question in the words it had before it was asked again. Those count only when he
  // quotes nothing open as it now stands, since another question may hold the same words.
  const isBefore = (ask: Ask, place: number) => replacedBy(ask, place).some(one => isQuoted(readSection(one.section).items[one.item]))
  const isAnswering = asks.open.some(ask => openItems(ask).some(place => isNow(ask, place))) ? isNow : isBefore
  for (const ask of asks.open) {
    const quoted = openItems(ask).filter(place => isAnswering(ask, place))
    // A question he quotes and then answers in words is answered by the words, not by a pick.
    const sent = picksIn(ask).filter(({ item }) => !quoted.includes(item))
    if (sent.length > 0) answers.push(answersFor(ask.section, sent))
    if (sent.length + quoted.length > 0) settles.push({ section: ask.section, items: [...quoted, ...sent.map(({ item }) => item)] })
  }
  if (settles.length > 0) return { text: [...answers, typed].join('\n\n'), settles, isForAll: false }
  return { text: typed, settles: live(asks.open).map(ask => ({ section: ask.section, items: [] })), isForAll: true }
}

/** The asks once a message meant for all of these has gone in: closed, to be reopened if he wants. */
export function closeAsks(asks: Asks, sections: string[]): Asks {
  const isClosing = (ask: Ask) => sections.includes(ask.section)
  return { ...asks, open: asks.open.filter(ask => !isClosing(ask)), closed: asks.open.filter(isClosing) }
}
