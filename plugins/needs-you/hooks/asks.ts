/** What is still open, kept with the conversation, and the changes made to it. */

import type { Ask, Asks } from '../types'
import { isSame, readSection } from './section'
import type { Split } from './section'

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

/** A reply with more than this under its section pushes the box off the screen by itself. */
const LONG_REPLY = 600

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
  const isLeft = (ask: Ask) => ask.done.length < readSection(ask.section).items.length
  return { ...asks, open: asks.open.map(moved).filter(isLeft), closed: asks.closed.map(moved).filter(isLeft) }
}

/**
 * The asks once a reply has put a new one. Whatever the new one asks again is done in the older
 * asks, whose boxes the reply has pushed up. If its answer is on its way, it is so in the new one.
 */
export function withAsk(asks: Asks, { before, section, after }: Split): Asks {
  const fresh = readSection(section).items
  const others = { ...asks, open: asks.open.filter(ask => ask.section !== section) }
  const older = others.open.reduce((now, ask) => {
    const again = readSection(ask.section).items.flatMap((item, i) => (fresh.some(one => isSame(one, item)) ? [i] : []))
    return move(now, ask.section, again, 'done')
  }, others)
  // A reply the engine draws in place of the box has no box in it either.
  const isBuried = after.length > LONG_REPLY || before.length > MARKDOWN_LIMIT
  const waiting = fresh.flatMap((item, place) =>
    asks.open.flatMap(ask =>
      readSection(ask.section).items.flatMap((one, i) => (ask.sending.includes(i) && isSame(one, item) ? [{ place, choice: ask.picks[String(i)] }] : [])),
    ),
  )
  const ask: Ask = {
    section,
    isBuried,
    done: [],
    sending: [...new Set(waiting.map(({ place }) => place))],
    picks: Object.fromEntries(waiting.flatMap(({ place, choice }) => (choice === undefined ? [] : [[String(place), choice]]))),
    explaining: [],
  }
  // What he has turned to stays, since he may be reading it above the prompt as the reply lands.
  return {
    ...older,
    open: [...older.open.map(one => ({ ...one, isBuried: true, explaining: [] })), ask].slice(-MOST_OPEN),
    closed: [],
    isFolded: false,
  }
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
  for (const ask of asks.open) {
    const { items } = readSection(ask.section)
    const quoted = openItems(ask).filter(place => {
      const question = items[place]?.question ?? ''
      return question !== '' && flat.includes(question)
    })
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
