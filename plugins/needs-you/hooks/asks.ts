/** What is still open, kept with the conversation, and the changes made to it. */

import type { Ask, Asks } from '../types'
import { likeness, readSection } from './section'

export const NONE: Asks = { open: [], closed: [], isFolded: false }

/** An answer to one item: its place in the section, and the choice pressed (0 for Done). */
export type Answer = { item: number; choice: number }

/** The most asks kept open at once. The oldest go first. */
const MOST_OPEN = 8

/** A reply with more than this under its section pushes the box off the screen by itself. */
const LONG_REPLY = 600

/**
 * How alike two asks are before the later is taken as the earlier one put again. Over 725 asks
 * that followed an unanswered one, repeats in new words scored 0.6 and up, and different
 * asks 0.5 and down.
 */
const SAME_ASK = 0.55

export function isOpen(ask: Ask, item: number): boolean {
  return !ask.done.includes(item)
}

/** The picks waiting to be sent, in the order they are asked. */
export function picksIn(ask: Ask): Answer[] {
  return Object.entries(ask.picks)
    .map(([item, choice]) => ({ item: Number(item), choice }))
    .filter(({ item }) => isOpen(ask, item))
    .sort((a, b) => a.item - b.item)
}

/** The asks with these items of one settled. An ask with nothing left open goes. */
export function settle(asks: Asks, section: string, items: number[]): Asks {
  const count = readSection(section).items.length
  const open = asks.open.flatMap(ask => {
    if (ask.section !== section) return [ask]
    const done = [...new Set([...ask.done, ...items])]
    const picks = Object.fromEntries(Object.entries(ask.picks).filter(([item]) => !done.includes(Number(item))))
    return done.length >= count ? [] : [{ ...ask, done, picks }]
  })
  return { ...asks, open }
}

/**
 * The asks once a reply has put a new one. Whatever the new one asks again is settled in the older
 * asks, whose boxes the reply has pushed up.
 */
export function withAsk(asks: Asks, section: string, after: string): Asks {
  const fresh = readSection(section).items
  let older: Asks = { ...asks, open: asks.open.filter(ask => ask.section !== section) }
  for (const ask of older.open) {
    const again = readSection(ask.section).items.flatMap((item, i) => (fresh.some(one => likeness(one, item) >= SAME_ASK) ? [i] : []))
    if (again.length > 0) older = settle(older, ask.section, again)
  }
  const ask: Ask = { section, isBuried: after.length > LONG_REPLY, done: [], picks: {}, explaining: [] }
  return {
    open: [...older.open.map(one => ({ ...one, isBuried: true, explaining: [] })), ask].slice(-MOST_OPEN),
    closed: [],
    isFolded: false,
  }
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

/** What a message Rob typed becomes, and what it leaves open. */
export function withMessage(asks: Asks, typed: string): { text: string; asks: Asks | null } {
  if (asks.open.length === 0) return { text: typed, asks: asks.closed.length > 0 ? { ...asks, closed: [] } : null }
  const flat = typed.replace(/\s+/g, ' ')
  const answers: string[] = []
  let left: Asks = { ...asks, closed: [] }
  let isAnswer = false
  for (const ask of asks.open) {
    const picked = picksIn(ask)
    const quoted = readSection(ask.section).items.flatMap((item, i) => (isOpen(ask, i) && item.question !== '' && flat.includes(item.question) ? [i] : []))
    // A question he quotes and then answers in words is answered by the words, not by a pick.
    const sent = picked.filter(({ item }) => !quoted.includes(item))
    if (sent.length > 0) answers.push(answersFor(ask.section, sent))
    if (sent.length + quoted.length === 0) continue
    isAnswer = true
    left = settle(left, ask.section, [...quoted, ...sent.map(({ item }) => item)])
  }
  if (!isAnswer) return { text: typed, asks: { ...asks, open: [], closed: asks.open } }
  return { text: [...answers, typed].join('\n\n'), asks: left }
}
