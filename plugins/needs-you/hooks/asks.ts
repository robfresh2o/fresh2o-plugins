/** What is still open, kept with the conversation, and the changes made to it. */

import type { Ask, Asks } from '../types'
import { STILL_OPEN, askOf, isSame, readSection } from './section'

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
  const { closed: _, ...rest } = withFolded(withFolded(older, again, true), [section], false)
  return { ...rest, open: [...older.open, ask].slice(-MOST_OPEN), closed: [], isFolded: false }
}

/** An item still waiting for Rob, with what the model is told of it. */
export type Waiting = { section: string; item: number; text: string; body: string }

export function waitingIn(ask: Ask): Waiting[] {
  const { intro, items } = readSection(ask.section)
  return openItems(ask).map(item => ({ section: ask.section, item, text: [intro, items[item]?.text ?? ''].filter(part => part !== '').join('\n'), body: items[item]?.body ?? '' }))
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
 * Items of an open section that an item of a newer one, `by`, puts again. `saysMore` is whether the newer
 * one has any fact, risk, choice or recommendation that the earlier one lacks.
 */
export type Repeat = { by: number; section: string; item: number; saysMore: boolean }

/** How much of the earlier version a repeat must run to, before it takes its place unasked. */
const FULL_ENOUGH = 0.9

/**
 * The asks once these earlier items are known to be asked again, each by one item of the section.
 *
 * After something Rob said the new one stays, which has his point worked in. In a turn he did not start,
 * a new one that says as much stays. A shorter one goes, because background work had Claude ask again in a
 * line, and the line took the place of the version he could answer from. But a shorter one with something
 * new in it is neither: both stay, since each has what the other lacks. One put as "still open" is taken
 * for a shorter one whoever started the turn.
 *
 * Only what still waits counts, on both sides, since he may have dealt with either meanwhile. Null when
 * nothing is left to do.
 */
export function withRepeats(asks: Asks, section: string, repeats: Repeat[], isRobs: boolean): Asks | null {
  const fresh = freshIn(asks, section)
  const earlier = earlierThan(asks, section)
  const still = repeats.flatMap(one => {
    const by = fresh.find(({ item }) => item === one.by)
    const old = earlier.find(({ section, item }) => section === one.section && item === one.item)
    return by === undefined || old === undefined ? [] : [{ by, old, saysMore: one.saysMore }]
  })
  const gone = fresh.flatMap(by => {
    const pairs = still.filter(one => one.by === by)
    const isShorter = (old: Waiting) => STILL_OPEN.test(by.body) || (!isRobs && by.text.length < old.text.length * FULL_ENOUGH)
    if (!pairs.some(({ old }) => isShorter(old))) return pairs.map(({ old }) => old)
    if (pairs.every(({ saysMore }) => !saysMore)) return [by]
    return isRobs ? pairs.map(({ old }) => old) : []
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
