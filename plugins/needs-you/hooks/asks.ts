/** What is still open, kept with the conversation, and the changes made to it. */

import type { Ask, Asks } from '../types'
import { askOf, isSame, readSection } from './section'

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

/** A short key for a section, from its words. */
export function keyOf(section: string): string {
  let hash = 5381
  for (const char of section) hash = (hash * 33 + (char.codePointAt(0) ?? 0)) >>> 0
  return hash.toString(36)
}

/** The most sections remembered as folded. The oldest open up again. */
const MOST_FOLDED = 200

/** The asks with these sections folded to a line in the chat, or not. */
export function withFolded(asks: Asks, sections: string[], isFolded: boolean): Asks {
  const keys = [...new Set(sections.map(keyOf))]
  const others = (asks.folded ?? []).filter(key => !keys.includes(key))
  const folded = isFolded ? [...others, ...keys].slice(-MOST_FOLDED) : others
  const { folded: _, ...rest } = asks
  return folded.length === 0 ? rest : { ...rest, folded }
}

/** Those of these sections that are open no more. */
export function goneFrom(asks: Asks, sections: string[]): string[] {
  return sections.filter(section => !asks.open.some(ask => ask.section === section))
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
  const ask: Ask = {
    section,
    done: [],
    sending: [...new Set(waiting.map(({ place }) => place))],
    picks: Object.fromEntries(waiting.flatMap(({ place, choice }) => (choice === undefined ? [] : [[String(place), choice]]))),
  }
  // What he has turned to stays, since he may be reading it above the prompt as the reply lands. An older
  // section with nothing left but what this one asks again is a line in the chat from now on.
  const again = goneFrom(older, others.open.map(one => one.section))
  // What a message closed can still be reopened, but for what is asked again here.
  const closed = older.closed.flatMap((one): Ask[] => {
    const { items } = readSection(one.section)
    const left = openItems(one).filter(place => !fresh.some(item => items[place] !== undefined && isSame(item, items[place])))
    return left.length === 0 ? [] : [{ ...one, done: items.flatMap((_, i) => (left.includes(i) ? [] : [i])) }]
  })
  return { ...withFolded(withFolded(older, again, true), [section], false), open: [...older.open, ask].slice(-MOST_OPEN), closed, isFolded: false }
}

/** An item still waiting for Rob, with what the model is told of it. */
export type Waiting = { section: string; item: number; text: string }

export function waitingIn(ask: Ask): Waiting[] {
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

/**
 * What a newer version of a question is to the earlier one: `complete` can be answered from by itself,
 * `reminder` says nothing the earlier one doesn't, and `partial` says something new but leaves out what the
 * earlier one gave.
 */
export type Version = 'complete' | 'reminder' | 'partial'

/** An item of an open section that an item of a newer one, `by`, puts again. */
export type Repeat = { by: number; section: string; item: number; version: Version }

/**
 * The asks once these earlier items are known to be asked again, each by one item of the section. A
 * complete version takes the place of the earlier one. A reminder goes: background work had Claude ask
 * again in a line, and the line took the place of the version Rob could answer from. With a partial one
 * both stay, since each has what the other lacks.
 *
 * Only what still waits counts, on both sides, since he may have dealt with either meanwhile. Null when
 * nothing is left to do.
 */
export function withRepeats(asks: Asks, section: string, repeats: Repeat[]): Asks | null {
  const fresh = freshIn(asks, section)
  const earlier = earlierThan(asks, section)
  const still = repeats.flatMap(one => {
    const by = fresh.find(({ item }) => item === one.by)
    const old = earlier.find(({ section, item }) => section === one.section && item === one.item)
    return by === undefined || old === undefined ? [] : [{ by, old, version: one.version }]
  })
  const gone = fresh.flatMap(by => {
    const pairs = still.filter(one => one.by === by)
    if (pairs.length > 0 && pairs.every(({ version }) => version === 'reminder')) return [by]
    return pairs.filter(({ version }) => version === 'complete').map(({ old }) => old)
  })
  if (gone.length === 0) return null
  const left = gone.reduce((now, one) => move(now, one.section, [one.item], 'done'), asks)
  return withFolded(left, goneFrom(left, gone.map(one => one.section)), true)
}

/**
 * The asks with nothing on its way, as they are when nothing is left running that would end the wait:
 * the plugin has just loaded, or the engine has put back a value kept with the conversation.
 */
export function atRest(asks: Asks): Asks {
  const rested = (ask: Ask): Ask => ({ ...ask, sending: [] })
  return { ...asks, open: asks.open.map(rested), closed: asks.closed.map(rested) }
}

/** What answers send as Rob's reply: each question, then the choice he made. */
export function answersFor(section: string, answers: Answer[]): string {
  const { items } = readSection(section)
  return answers
    .flatMap(({ item: place, choice }) => {
      const item = items[place]
      if (item === undefined) return []
      return [`${askOf(item)}\n${item.kind === 'decision' ? (item.choices[choice]?.answer ?? '') : 'Done'}`]
    })
    .join('\n\n')
}

/** The item in front of Rob above the prompt: the one he has turned to, or the first without a pick, or the first. */
export function showing(asks: Asks): Asks['at'] {
  const places = asks.open.flatMap(ask => openItems(ask).map(item => ({ section: ask.section, item, isPicked: ask.picks[String(item)] !== undefined })))
  const front = places.find(({ section, item }) => section === asks.at?.section && item === asks.at.item) ?? places.find(({ isPicked }) => !isPicked) ?? places[0]
  return front && { section: front.section, item: front.item }
}

/** The items of one ask that a message settles. */
export type Settled = { section: string; items: number[] }

/** What a message Rob typed becomes, and the items it settles: the picks he has made, which go with it. */
export function withMessage(asks: Asks, typed: string): { text: string; settles: Settled[] } {
  const picked = asks.open.map(ask => ({ section: ask.section, answers: picksIn(ask) })).filter(({ answers }) => answers.length > 0)
  return {
    text: [...picked.map(({ section, answers }) => answersFor(section, answers)), typed].join('\n\n'),
    settles: picked.map(({ section, answers }) => ({ section, items: answers.map(({ item }) => item) })),
  }
}

/** The asks without the items a message dealt with, which can be reopened: `closed` holds them as asks with only those items open. */
export function closeItems(asks: Asks, dealt: Settled[]): Asks {
  const closed = dealt.flatMap(({ section, items }): Ask[] => {
    const ask = asks.open.find(one => one.section === section)
    const left = ask === undefined ? [] : items.filter(item => isOpen(ask, item))
    if (ask === undefined || left.length === 0) return []
    return [{ section, done: readSection(section).items.flatMap((_, i) => (left.includes(i) ? [] : [i])), sending: [], picks: {} }]
  })
  const open = closed.reduce((now, ask) => move(now, ask.section, openItems(ask), 'done'), asks)
  // Two messages can each close part of one section, which is still one ask to reopen.
  const both = (one: Ask): Ask => ({ ...one, done: one.done.filter(item => !closed.some(other => other.section === one.section && isOpen(other, item))) })
  const fresh = closed.filter(ask => !asks.closed.some(one => one.section === ask.section))
  return { ...open, closed: [...asks.closed.map(both), ...fresh] }
}

/** The asks with what a message closed open again, each in its own section if that is still there. */
export function reopened(asks: Asks): Asks {
  const back = (ask: Ask) => asks.closed.filter(one => one.section === ask.section).flatMap(openItems)
  const open = asks.open.map((ask): Ask => ({ ...ask, done: ask.done.filter(item => !back(ask).includes(item)) }))
  return { ...asks, open: [...asks.closed.filter(one => !asks.open.some(ask => ask.section === one.section)), ...open], closed: [] }
}
