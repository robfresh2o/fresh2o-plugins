/**
 * Keeps the part of a reply that needs Rob in front of him until he has dealt with it.
 *
 * Rob's global CLAUDE.md has Claude open any reply that needs him with a line reading
 * `**Needs you**`. This finds that line, draws the section under it in a box, and puts the
 * Claude creature from the Stream Deck's Status key beside it, hopping to the same ratified
 * timeline while the ask is open and standing still after.
 *
 * Each thing in the section is one item, answered on its own: a decision has a button per choice, an
 * action has Done, and every item has a field to type in, for another answer or a question. The answer to
 * the only decision open goes at once. Where several are open the picks collect, and send together,
 * some now and the rest later, or along with a message Rob types.
 *
 * The box above the prompt holds all of an item, since Rob often comes back to it long after the chat has
 * moved on. The chat keeps a line in its place, with the item's title. An ask stays until Rob has dealt
 * with it, and a shorter repeat of it from background work never takes its place. Open asks are kept with
 * the conversation, so they are still open when the session is resumed.
 *
 * `section.ts` reads the reply, `asks.ts` keeps what is open, and `repeats.ts` has a small model say whether
 * a new ask puts an open one again in other words, and which asks a message Rob typed deals with. Those
 * are the only model calls.
 */

import type { EngineInterface, Register, RenderInput } from 'claude-code'

import type { Ask, Asks } from '../types'
import { MARKDOWN_LIMIT, NONE, answersFor, atRest, closeItems, decisionsIn, earlierThan, freshIn, isOpen, live, move, openItems, picksIn, recommendedIn, reopened, turnTo, waitingIn, withAsk, withMessage, withRepeats } from './asks'
import type { Answer, Waiting } from './asks'
import { DEALT, DEALT_JUDGE, JUDGE, JUDGE_MODEL, REPEATS, dealtIn, dealtPrompt, judgePrompt, repeatsIn } from './repeats'
import { CLOSER, askOf, blocksOf, drawnOf, isNumbered, readSection, split, titleOf, withoutCloser } from './section'
import type { Item } from './section'

const ref = { plugin: 'needs-you', key: 'asks' } as const

/** The Status key's body colour, `BODY` in the deck's `plugin/tools/export_faces.py`. */
const BODY = '#d77757'

/**
 * What Claude is told. In December 2026 half of 220 asks could not be answered from the box: their reasons
 * were left in the chat, or a background turn had put them again in a line. The closing line is there because the
 * desktop app marks a session as waiting when the last lines of its reply hold a "?" (engine 2.1.354).
 */
const RULES = `# Writing the "Needs you" section

The needs-you plugin takes the **Needs you** section out of a reply and shows it in a box above the prompt, where it stays until the user has dealt with it. The chat keeps only its title. The user often comes back hours later, when the chat has moved on, and answers from the box alone. So the section must hold everything needed to answer, including the reasoning that bears on it, whatever other instructions say about keeping it short or putting reasons after it.

Write one bullet for each thing, with everything under it indented by two spaces and a blank line between the parts:

- **A title that says what it is about**

  What this is and why it has come up, for someone who has forgotten the conversation.

  What you propose, and an example or the case against if it would change the answer. Use short bullets where there are several points.

  The question, on a line of its own?
  1. An answer (recommended)
  2. A different answer

- Aim for 40 to 90 words before the choices, in at most four short paragraphs or lists. The box shows about eight lines, and the user has to scroll for the rest.
- Never point outside it: no "above", "below", "my last message" or "as discussed". Explain or leave out any name or number the user may not remember.
- Each choice is an answer you can act on with no further word from the user. The box always has a field for typing something else, so never write a choice such as "Something else", "Not quite" or "Change it, and I'll tell you how". One choice is fine.
- For something the user must do, give the steps and any command in full, under a line that doesn't end in "?".
- An open question is still on the user's screen, so don't put it again, and don't write "Still open". A reply after background work leaves the section out unless it has something new to ask.
- Put a question again only when the question itself has changed, or when the user asked about it or misunderstood it. Then write the whole of it afresh, with what they asked worked in.

When a reply has the section, or an earlier question is still unanswered, make the reply's very last line exactly this, on a line of its own:

${CLOSER}

The plugin hides that line. The app reads it to mark the session as waiting for the user. Leave it out of every other reply, and do not mention it.`

/**
 * The creature, transcribed cell for cell from `cells()` in the deck's `plugin/tools/export_faces.py`.
 * The eyes are the holes at (2, 2) and (8, 2). Row 7 is the lower half of the legs, which the
 * hop tucks away.
 */
function sprite(): { body: string; feet: string } {
  const cells: Array<[number, number]> = []
  for (const r of [0, 1]) for (let c = 1; c <= 9; c++) cells.push([c, r])
  for (let c = 0; c <= 10; c++) if (c !== 2 && c !== 8) cells.push([c, 2])
  for (let c = 0; c <= 10; c++) cells.push([c, 3])
  for (const r of [4, 5]) for (let c = 1; c <= 9; c++) cells.push([c, r])
  for (const c of [1, 3, 7, 9]) cells.push([c, 6])
  const rect = ([c, r]: [number, number]) => `<rect x="${c}" y="${r}" width="1" height="1"/>`
  return {
    body: cells.map(rect).join(''),
    feet: [1, 3, 7, 9].map(c => rect([c, 7])).join(''),
  }
}

/**
 * The hop, as ratified on the deck (`HOP` in `plugin/src/hop.ts`): nine frames over 1680 ms.
 * The offsets are the deck's 216 px render divided by its 15 px cell, so they are in cells
 * here. Frames 3 to 5 have the legs tucked.
 */
const HOP_TIMES = '0;0.41667;0.45833;0.5119;0.57738;0.63095;0.67262;0.72619;0.7619'
const HOP_OFFSETS = '0 0;0 -0.5333;0 -1.4667;0 -2;0 -1.4667;0 -0.5333;0 0;0 0.1333;0 0'

// Drawn as an image, not in the interactive frame. `SvgProps.isInteractive` says SMIL needs the
// frame, but in the desktop app (engine 2.1.286, 3 October 2026) an image plays it and stays
// transparent, while the frame paints an opaque white page behind the SVG whatever it declares.
function creature(isHopping: boolean): string {
  const { body, feet } = sprite()
  const hop = isHopping
    ? `<animateTransform attributeName="transform" type="translate" calcMode="discrete" dur="1.68s" repeatCount="indefinite" keyTimes="${HOP_TIMES}" values="${HOP_OFFSETS}"/>`
    : ''
  const tuck = isHopping
    ? '<animate attributeName="opacity" calcMode="discrete" dur="1.68s" repeatCount="indefinite" keyTimes="0;0.45833;0.63095" values="1;0;1"/>'
    : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-0.5 -2.5 12 11" width="48" height="44" shape-rendering="crispEdges"><g fill="${BODY}">${hop}${body}<g>${tuck}${feet}</g></g></svg>`
}

/**
 * Whether a prompt is Rob's own. In the desktop app and the terminal what he types is stamped
 * `composer`, and from his phone `bridge`. The desktop app's own events reach the session as `sdk`,
 * as does everything a host that stamps nothing sends, so those count unless they open the way
 * the app's events do: a hyphenated tag (`<ci-monitor-event>`) or `[Cross-session`.
 */
function isFromRob(origin: { kind: string }, text: string): boolean {
  if (origin.kind === 'composer' || origin.kind === 'bridge') return true
  return origin.kind === 'sdk' && !/^\s*(<[a-z]+(-[a-z]+)+[\s>]|\[Cross-session)/.test(text)
}

/** `3 questions`, `1 thing to do`, or `4 things` when an ask holds both. */
function countOf(items: Item[]): string {
  const actions = items.filter(item => item.kind === 'action').length
  const [one, many] = actions === 0 ? ['question', 'questions'] : actions === items.length ? ['thing to do', 'things to do'] : ['thing', 'things']
  return `${items.length} ${items.length === 1 ? one : many}`
}

/**
 * A short key for a box above the prompt, from its words. By its place in the list, the next box
 * would take the key as one is answered, and a second press would land on it.
 */
function keyOf(section: string): string {
  let hash = 5381
  for (const char of section) hash = (hash * 33 + (char.codePointAt(0) ?? 0)) >>> 0
  return hash.toString(36)
}

/** The items of an ask still waiting for Rob. */
function itemsLeft(ask: Ask): Item[] {
  const { items } = readSection(ask.section)
  return openItems(ask).flatMap(place => items[place] ?? [])
}

async function readAsks($: EngineInterface): Promise<Asks> {
  return (await $.state.get(ref)).value ?? NONE
}

/**
 * Writes what `change` makes of the asks as they stand, not as a drawing saw them, and tries again
 * if another press wrote in between. `null` from `change` writes nothing. Says whether it wrote.
 */
async function changeAsks($: EngineInterface, change: (asks: Asks) => Asks | null): Promise<boolean> {
  for (let tries = 0; tries < 5; tries++) {
    const now = await $.state.get(ref)
    const next = change(now.value ?? NONE)
    if (next === null) return false
    const wrote = await $.state.set(ref, next, { ifVersion: now.version, lasts: 'transcript' })
    if (wrote.isSet) return true
  }
  return false
}

/** How long after a turn ends the app takes its session as at rest. */
const REST_MS = 1500

/** How long an answer waits for the app to take its mark off. The answer matters and the mark does not. */
const DOT_MS = 1000

/** A mark the app would not take off, because the session was working. `turn.complete` tries once more. */
const dot = { isOwed: false }

/**
 * Takes the waiting mark off this session in the desktop app's sidebar once nothing is open, as "Mark
 * as completed" on its row does. The app does that by itself only for a message it records as
 * typed, and it records what a mod submits as the mod's (engine 2.1.354, December 2026). It
 * settles the question that stands and no later one. Says whether the mark is still owed: the app
 * refuses while the session works.
 */
async function clearDot($: EngineInterface): Promise<boolean> {
  if (live((await readAsks($)).open).length > 0) return false
  try {
    const late = $.clock.sleep(DOT_MS).then(() => ({ isError: true }))
    return (await Promise.race([$.mcp.call('ccd_sidebar', 'mark_completed', { session_id: 'self' }), late])).isError
  } catch {
    // Not in the desktop app, which is the only one with the mark.
    return false
  }
}

/** Whether the desktop app takes this reply for a question: a "?" in its last two lines. It marks those itself. */
function endsAsking(text: string): boolean {
  return text.split('\n').filter(line => line.trim() !== '').slice(-2).some(line => /\?[*_`)"']*(\s|$)/.test(line))
}

/** Submits as Rob, and says whether it went in. It waits for a turn under way to end first. */
async function submit($: EngineInterface, text: string): Promise<boolean> {
  // Before it goes, since the session works from then on. An answer pressed while it already works
  // waits for that turn to end, so the mark is then for the end of the turn the answer starts.
  const isOwed = await clearDot($)
  try {
    const sent = await $.prompt.submit({ text, asUser: true })
    if (sent.drop === undefined) {
      turn.isRobs = true
      dot.isOwed = isOwed
      return true
    }
  } catch {
    // Refused all the same, and told below.
  }
  $.ui.toast('That did not reach Claude, so the question is still open.')
  return false
}

/**
 * Sends answers to these boxes as one reply from Rob, once: only the press that sets the items
 * sending goes on. `choose` picks them from each ask as it stands, since a drawing can be a
 * press behind.
 */
async function send($: EngineInterface, sections: string[], choose: (ask: Ask) => Answer[]): Promise<void> {
  let sent: Array<{ section: string; answers: Answer[] }> = []
  let left = 0
  const isTaken = await changeAsks($, asks => {
    const chosen = asks.open.filter(ask => sections.includes(ask.section)).map(ask => ({ ask, answers: choose(ask) }))
    sent = chosen.filter(({ answers }) => answers.length > 0).map(({ ask, answers }) => ({ section: ask.section, answers }))
    if (sent.length === 0 || chosen.some(({ ask, answers }) => answers.some(({ item }) => !isOpen(ask, item)))) return null
    left = chosen.flatMap(({ ask, answers }) => {
      const { items } = readSection(ask.section)
      return openItems(ask).filter(place => items[place]?.kind !== 'action' && !answers.some(({ item }) => item === place))
    }).length
    return sent.reduce((now, { section, answers }) => {
      const picks = Object.fromEntries(answers.map(({ item, choice }) => [String(item), choice]))
      const picked = { ...now, open: now.open.map(ask => (ask.section === section ? { ...ask, picks: { ...ask.picks, ...picks } } : ask)) }
      return move(picked, section, answers.map(({ item }) => item), 'sending')
    }, asks)
  })
  if (!isTaken) return
  const rest = left > 0 ? `\n\n(I haven't answered the other ${left === 1 ? 'question' : `${left} questions`} yet.)` : ''
  const isIn = await submit($, sent.map(({ section, answers }) => answersFor(section, answers)).join('\n\n') + rest)
  await changeAsks($, asks => sent.reduce((now, { section, answers }) => move(now, section, answers.map(({ item }) => item), isIn ? 'done' : 'open'), asks))
}

/** Dismisses, and takes the mark off when nothing is left to wait for. */
async function dismiss($: EngineInterface, change: (asks: Asks) => Asks): Promise<void> {
  await changeAsks($, change)
  dot.isOwed = await clearDot($)
}

/** How long the model has to say whether a new ask repeats an open one. */
const JUDGE_MS = 20000

/** Whether the turn under way, or the last one, answers something Rob said. */
const turn = { isRobs: false }

/**
 * Leaves one version on the screen of what a new section asks again in other words. Away from the turn, so
 * that nothing waits for it. When the model can't be asked, or doesn't answer, every ask stays.
 */
async function settleRepeats($: EngineInterface, section: string, isRobs: boolean): Promise<void> {
  const asks = await readAsks($)
  const earlier = earlierThan(asks, section)
  const fresh = freshIn(asks, section)
  if (earlier.length === 0 || fresh.length === 0) return
  const textOf = ({ text }: Waiting) => text
  try {
    const answer = await $.model.complete({ model: JUDGE_MODEL, system: JUDGE, prompt: judgePrompt(earlier.map(textOf), fresh.map(textOf)), schema: REPEATS, timeoutMs: JUDGE_MS })
    if (!answer.isAnswered) return
    const repeats = repeatsIn(answer.text, earlier.length, fresh.length).flatMap(pair => {
      const one = earlier[pair.earlier]
      const by = fresh[pair.fresh]
      return one === undefined || by === undefined ? [] : [{ by: by.item, section: one.section, item: one.item }]
    })
    if (repeats.length > 0) await changeAsks($, now => withRepeats(now, section, repeats, isRobs))
  } catch {
    // The person's settings don't allow the model.
  }
}

/**
 * Takes off the screen what a message from Rob deals with, out of the items open when he sent it. A question
 * about one leaves it open. So does no answer from the model: a box left on costs a press, and one lost
 * may never be asked again.
 */
async function settleDealt($: EngineInterface, message: string, waiting: Waiting[]): Promise<void> {
  if (waiting.length === 0) return
  try {
    const answer = await $.model.complete({ model: JUDGE_MODEL, system: DEALT_JUDGE, prompt: dealtPrompt(waiting.map(({ text }) => text), message), schema: DEALT, timeoutMs: JUDGE_MS })
    if (!answer.isAnswered) return
    const dealt = dealtIn(answer.text, waiting.length).flatMap(place => waiting[place] ?? [])
    if (dealt.length === 0) return
    await changeAsks($, now => closeItems(now, [...new Set(dealt.map(({ section }) => section))].map(section => ({ section, items: dealt.filter(one => one.section === section).map(({ item }) => item) }))))
    dot.isOwed = await clearDot($)
  } catch {
    // The person's settings don't allow the model.
  }
}

/** Sends what Rob typed in an item's field, with what it is about. The model says whether that settles the item. */
async function reply($: EngineInterface, section: string, place: number, typed: string): Promise<void> {
  const words = typed.trim()
  if (words === '') return
  const mark = (asks: Asks, isWaiting: boolean): Asks => ({
    ...asks,
    open: asks.open.map(ask =>
      ask.section === section ? { ...ask, explaining: [...ask.explaining.filter(item => item !== place), ...(isWaiting ? [place] : [])] } : ask,
    ),
  })
  const isTaken = await changeAsks($, asks => {
    const ask = asks.open.find(ask => ask.section === section)
    return ask === undefined || !isOpen(ask, place) || ask.explaining.includes(place) ? null : mark(asks, true)
  })
  const item = readSection(section).items[place]
  if (!isTaken || item === undefined) return
  if (!(await submit($, `${askOf(item)}\n\n${words}`))) return void (await changeAsks($, asks => mark(asks, false)))
  const waiting = (await readAsks($)).open.filter(ask => ask.section === section).flatMap(waitingIn).filter(one => one.item === place)
  await settleDealt($, words, waiting)
}

/** Presses a choice, or takes the press back. `onward` is the question to turn to after a press above the prompt. */
async function pick($: EngineInterface, section: string, place: number, choice: number, onward?: () => Asks['at']): Promise<void> {
  await changeAsks($, asks => {
    const ask = asks.open.find(ask => ask.section === section)
    if (ask === undefined || !isOpen(ask, place)) return null
    const { [String(place)]: held, ...others } = ask.picks
    const isTakenBack = held === choice
    const picks = isTakenBack ? others : { ...others, [String(place)]: choice }
    const picked = { ...asks, open: asks.open.map(one => (one === ask ? { ...ask, picks } : one)) }
    return onward === undefined || isTakenBack ? picked : turnTo(picked, onward())
  })
}

export const register: Register = on => {
  on('prompt.compose', async (_$, e, next) => {
    const result = await next(e)
    return { ...result, sections: [...result.sections, { id: 'needs-you:rules', text: RULES, scope: 'session' as const }] }
  })

  // The final text of a turn is what the deck reads too (`last_assistant_message` at Stop). Only the
  // main conversation counts: a subagent finishing is not a reply to Rob, and Stop fires only for
  // the main loop.
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId !== undefined) return result
    const found = split(withoutCloser(result.text))
    await changeAsks($, asks => {
      if (found !== null && found.section !== '' && found.section.length <= MARKDOWN_LIMIT) return withAsk(asks, found.section)
      if (asks.open.length === 0) return null
      return { ...asks, open: asks.open.map(ask => ({ ...ask, explaining: [] })) }
    })
    if (dot.isOwed) {
      dot.isOwed = false
      // The app marks a turn that failed, or that ends on a question, and those marks are new.
      if (e.reason === 'answer' && !endsAsking(result.text)) $.clock.after(REST_MS, () => void clearDot($))
    }
    const { isRobs } = turn
    turn.isRobs = false
    if (found !== null && earlierThan(await readAsks($), found.section).length > 0) $.clock.after(0, () => void settleRepeats($, found.section, isRobs))
    return result
  })

  // A resume or a rewind brings back the asks as they were kept, perhaps with an answer on its way that
  // nothing will now end. So does a reload of the plugin, which leaves the value but not the wait.
  on('state.set', { plugin: 'needs-you', key: 'asks' }, ($, e, next) => next(next.origin.plugin === 'engine' ? { ...e, value: atRest(e.value) } : e))
  on('session.start', async ($, e, next) => {
    await changeAsks($, asks => (asks.open.length + asks.closed.length > 0 ? atRest(asks) : null))
    return next(e)
  })

  // A message Rob types carries the picks he has made with it, and settles those. What else it deals with
  // is for the model to say, once it has gone in, and that can be reopened. A slash command answers
  // nothing. A prompt he did not send (a background task, another session, the app's pull request
  // monitor) leaves every ask alone.
  on('prompt.submit', async ($, e, next) => {
    const isRobs = isFromRob(e.origin, e.text)
    if (isRobs) turn.isRobs = true
    if (e.command !== undefined || !isRobs) return next(e)
    let sent = withMessage(NONE, e.text)
    let waiting: Waiting[] = []
    await changeAsks($, asks => {
      sent = withMessage(asks, e.text)
      waiting = asks.open.flatMap(waitingIn).filter(({ section, item }) => !sent.settles.some(one => one.section === section && one.items.includes(item)))
      if (asks.open.length + asks.closed.length === 0) return null
      return sent.settles.reduce<Asks>((now, { section, items }) => move(now, section, items, 'sending'), { ...asks, closed: [] })
    })
    const settle = (to: 'done' | 'open') =>
      changeAsks($, asks => (sent.settles.length === 0 ? null : sent.settles.reduce((now, { section, items }) => move(now, section, items, to), asks)))
    try {
      const result = await next(sent.text === e.text ? e : { ...e, text: sent.text })
      await settle(result.drop === undefined ? 'done' : 'open')
      if (result.drop === undefined && waiting.length > 0) $.clock.after(0, () => void settleDealt($, e.text, waiting))
      return result
    } catch (error) {
      await settle('open')
      throw error
    }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || e.props.view.agentId !== undefined) return next(e)
    const asks = await readAsks($)
    const { Box, Text, Button } = $.ui.resolve(e)

    const open = live(asks.open)
    const closed = live(asks.closed)

    if (open.length === 0 && closed.length > 0) {
      const items = closed.flatMap(itemsLeft)
      return (
        <Box flexDirection="row" columnGap={1} alignItems="center">
          <Text dimColor>Your message closed {countOf(items)}.</Text>
          <Button key="reopen" label="Reopen" onPress={() => changeAsks($, reopened)} />
          <Button key="forget" label="OK" plain onPress={() => changeAsks($, now => ({ ...now, closed: [] }))} />
        </Box>
      )
    }

    if (open.length === 0) return next(e)
    const fold = () => changeAsks($, now => ({ ...now, isFolded: !now.isFolded }))
    if (asks.isFolded) {
      return (
        <Box flexDirection="row" columnGap={1} alignItems="center">
          <Text color={BODY} bold>Needs you</Text>
          <Text dimColor>{countOf(open.flatMap(itemsLeft))}</Text>
          <Button key="fold" label="Show" plain onPress={fold} />
        </Box>
      )
    }

    // One question at a time, and all of it. The desktop app shows about fifteen lines before it scrolls
    // (`max-h-[min(15lh+48px,50vh)]`, app of December 2026), so `RULES` asks for questions that fit.
    const places = open.flatMap(ask => openItems(ask).map(item => ({ ask, item })))
    const turned = places.findIndex(({ ask, item }) => ask.section === asks.at?.section && item === asks.at.item)
    const unpicked = places.findIndex(({ ask, item }) => ask.picks[String(item)] === undefined)
    const index = turned >= 0 ? turned : Math.max(0, unpicked)
    const shown = places[index]
    const item = shown === undefined ? undefined : readSection(shown.ask.section).items[shown.item]
    if (shown === undefined || item === undefined) return next(e)
    const { section } = shown.ask
    const turnBy = (by: number) => {
      const place = places[(index + by + places.length) % places.length]
      return changeAsks($, now => (place === undefined ? null : turnTo(now, { section: place.ask.section, item: place.item })))
    }
    // On from the one shown to the next without a pick. When there is none, back to the first without.
    const onward = (): Asks['at'] => {
      const place = places.slice(index + 1).find(({ ask, item }) => ask.picks[String(item)] === undefined)
      return place && { section: place.ask.section, item: place.item }
    }
    const { answers, footer } = controls($, e, open, ask => `${keyOf(ask.section)}-`, onward)
    const { intro } = readSection(section)
    const { heading, text } = drawnOf(item)
    const { Markdown } = $.ui.resolve(e)
    const drop = () => dismiss($, now => turnTo(move(now, section, [shown.item], 'done'), onward()))
    return (
      <Box flexDirection="row" columnGap={2}>
        <Box flexShrink={0} alignItems="flex-start">{figure($, e, true)}</Box>
        <Box flexDirection="column" flexGrow={1} flexShrink={1} rowGap="sm">
          <Box flexDirection="row" columnGap={1} alignItems="flex-start">
            <Box flexShrink={0}><Text color={BODY} bold>Needs you</Text></Box>
            {places.length > 1 ? <Box flexShrink={0}><Text dimColor>{`${index + 1} of ${places.length}`}</Text></Box> : null}
            <Box flexGrow={1} flexShrink={1}>{heading ? <Text bold>{heading}</Text> : null}</Box>
            <Box flexDirection="row" flexShrink={0} columnGap={1}>
              {places.length > 1 ? <Button key="back" label="Back" plain onPress={() => turnBy(-1)} /> : null}
              {places.length > 1 ? <Button key="next" label="Next" plain onPress={() => turnBy(1)} /> : null}
              <Button key="fold" label="Hide" plain onPress={fold} />
              <Button key={`${keyOf(section)}-dismiss-${shown.item}`} label="Dismiss" plain onPress={drop} />
            </Box>
          </Box>
          <Box flexDirection="column" rowGap="xs">
            {blocksOf([intro, text].filter(part => part !== '').join('\n\n')).map((block, i) => <Markdown key={`block-${i}`} text={block} />)}
          </Box>
          {answers(shown.ask, item, shown.item)}
          {footer()}
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const text = withoutCloser(e.props.text)
    const found = split(text)
    if (found === null || [found.before, found.section, found.after].some(part => part.length > MARKDOWN_LIMIT)) {
      return next(text === e.props.text.trimEnd() ? e : { ...e, props: { ...e.props, text } })
    }
    const asks = await readAsks($)
    const { Box, Text, Markdown, Button } = $.ui.resolve(e)
    // The box above the prompt has all of it, so here a line with its title stands in, while it is open and
    // after. A phone may keep those rows out of sight, and VS Code is untried, so there an open one is
    // drawn in the reply.
    const { section } = found
    const ask = live(asks.open).find(ask => ask.section === section)
    const isInReply = ask !== undefined && e.surface !== 'desktop' && e.surface !== 'terminal'
    const isShown = ask === undefined && asks.shown?.includes(keyOf(section)) === true
    const { items } = readSection(section)
    return (
      <Box flexDirection="column">
        {found.before ? <Markdown text={found.before} /> : null}
        {isInReply || isShown ? (
          <Box marginY={1}>{box($, e, asks, section)}</Box>
        ) : (
          <Box flexDirection="row" columnGap={1} marginY={1} alignItems="center">
            <Text color={BODY} bold dimColor={ask === undefined}>Needs you</Text>
            <Text dimColor wrap="truncate-end">{items.length === 0 ? '' : items.length === 1 && items[0] ? titleOf(items[0]) : countOf(items)}</Text>
            {ask === undefined && section !== '' ? <Button key="show" label="Show" plain onPress={() => changeAsks($, now => withShown(now, section, true))} /> : null}
          </Box>
        )}
        {found.after ? <Markdown text={found.after} /> : null}
      </Box>
    )
  })
}

/** The most sections kept opened up in the chat. */
const MOST_SHOWN = 20

/** The asks with a section's line in the chat opened up, or closed again. */
function withShown(asks: Asks, section: string, isShown: boolean): Asks {
  const others = (asks.shown ?? []).filter(key => key !== keyOf(section))
  return { ...asks, shown: isShown ? [...others, keyOf(section)].slice(-MOST_SHOWN) : others }
}

/** The creature, or a mark in its place. The terminal hands out an Svg that draws nothing, so the surface decides. */
function figure($: EngineInterface, e: RenderInput, isHopping: boolean) {
  if (e.surface === 'terminal') {
    const { Text } = $.ui.resolve(e)
    return <Text color={BODY} bold>{isHopping ? '▲' : '■'}</Text>
  }
  const { Svg } = $.ui.resolve(e)
  return <Svg source={creature(isHopping)} alt={isHopping ? 'Claude hopping' : 'Claude'} width={48} height={44} />
}

/**
 * The buttons for these asks: `answers` draws one item's, and `footer` those for them all. `keysOf`
 * starts the keys of an ask's buttons, so boxes in one site keep theirs apart. `onward` is `pick`'s.
 *
 * Rows of buttons need `md` between them. The desktop app draws a button 4 px over its row at the top and
 * the bottom, so the 8 px of `xs` leaves two rows touching.
 */
function controls($: EngineInterface, e: RenderInput, asks: Ask[], keysOf: (ask: Ask) => string, onward?: () => Asks['at']) {
  const { Box, Text, Button, Input } = $.ui.resolve(e)
  const sections = asks.map(ask => ask.section)
  const picked = asks.flatMap(picksIn)
  const decisions = asks.flatMap(ask => decisionsIn(ask).map(item => ({ ask, item })))
  const openCount = asks.flatMap(openItems).length
  const footerKeys = asks.length === 1 && asks[0] ? keysOf(asks[0]) : 'all-'

  // The last decision answers at once. While others wait, a press is a pick, so that Rob is not
  // sending a message per question.
  const press = (ask: Ask, place: number, choice: number) => {
    const isAlone = picked.length === 0 && decisions.every(one => one.ask === ask && one.item === place)
    return isAlone ? send($, [ask.section], () => [{ item: place, choice }]) : pick($, ask.section, place, choice, onward)
  }

  const answers = (ask: Ask, item: Item, place: number) => {
    // Long choices are listed by whoever draws the question, and their buttons carry the numbers.
    const numbered = isNumbered(item)
    const held = ask.picks[String(place)]
    const keys = keysOf(ask)
    const isWaiting = ask.explaining.includes(place)
    return (
      // The field shares the row with the buttons where there is room, and takes a row of its own where not.
      <Box flexDirection="row" flexWrap="wrap" columnGap={1} rowGap="md" alignItems="flex-start">
        {item.choices.map((choice, c) => {
          const face = numbered ? choice.number : choice.label
          return (
            <Button
              key={`${keys}choice-${place}-${c}`}
              label={held === c ? `✓ ${face}` : face}
              variant={choice.isRecommended ? 'primary' : 'secondary'}
              onPress={() => press(ask, place, c)}
            />
          )
        })}
        {item.kind === 'action' ? <Button key={`${keys}done-${place}`} label={held === undefined ? 'Done' : '✓ Done'} onPress={() => press(ask, place, 0)} /> : null}
        {isWaiting ? (
          <Text dimColor>Sent. Claude's reply comes in the chat, and this stays until it is settled.</Text>
        ) : (
          <Box flexDirection="column" flexGrow={1} minWidth={FIELD_COLUMNS}>
            <Input key={`${keys}reply-${place}`} rows={2} placeholder={PLACEHOLDER[item.kind]} submitLabel="Send" onSubmit={typed => void reply($, ask.section, place, typed)} />
          </Box>
        )}
      </Box>
    )
  }

  const canAccept = decisions.length > 1 && asks.flatMap(recommendedIn).every(({ choice }) => choice >= 0) && picked.length < decisions.length
  const footer = () =>
    picked.length === 0 && !canAccept ? null : (
      <Box flexDirection="row" flexWrap="wrap" columnGap={1} rowGap="md" alignItems="center">
        {picked.length > 0 ? (
          <Button
            key={`${footerKeys}send`}
            label={decisions.every(({ ask, item }) => ask.picks[String(item)] !== undefined) ? 'Send answers' : `Send ${picked.length} of ${openCount}`}
            variant="primary"
            onPress={() => send($, sections, picksIn)}
          />
        ) : null}
        {canAccept ? (
          <Button key={`${footerKeys}accept`} label={picked.length > 0 ? 'Send, with recommended for the rest' : `Accept all ${decisions.length} recommended`} onPress={() => send($, sections, recommendedIn)} />
        ) : null}
      </Box>
    )

  return { answers, footer }
}

/**
 * The least width of the field. It has two rows because the desktop app draws a field of one row about
 * twenty characters wide whatever room it has, and stretches a taller one (app of December 2026).
 */
const FIELD_COLUMNS = 40

/** What the field under an item says it is for. */
const PLACEHOLDER: Record<Item['kind'], string> = {
  decision: 'Or type a different answer, or ask a question',
  question: 'Type your answer, or ask a question',
  action: 'Stuck? Ask about it here',
}

/**
 * The box: the creature, the label and what the section asks. With nothing in it still waiting for
 * Rob it is settled, and shows the section as written.
 */
function box($: EngineInterface, e: RenderInput, asks: Asks, section: string) {
  const isHeld = asks.open.some(ask => ask.section === section)
  const ask = live(asks.open).find(ask => ask.section === section)
  const { Box, Text, Markdown, Button } = $.ui.resolve(e)

  return (
    <Box flexDirection="row" borderStyle="round" borderColor={BODY} borderDimColor={ask === undefined} paddingX={1} columnGap={2} flexGrow={1}>
      <Box flexShrink={0} alignItems="flex-start">{figure($, e, ask !== undefined)}</Box>
      <Box flexDirection="column" flexGrow={1} flexShrink={1} rowGap="xs">
        <Text color={BODY} bold>Needs you</Text>
        {ask === undefined ? settled() : open(ask)}
      </Box>
    </Box>
  )

  // Buttons only while the ask is open: once Rob has answered, an old box pressing out a reply would
  // answer a question nobody is asking any more. Reopen makes it a live one again, once no answer
  // to it is on its way.
  function settled() {
    if (section === '') return null
    const reopen = () =>
      changeAsks($, asks => {
        if (asks.open.some(one => one.section === section)) return null
        const shut = asks.closed.find(one => one.section === section)
        const fresh = { section, done: [], sending: [], picks: {}, explaining: [] }
        const back = shut ?? fresh
        const again = { ...asks, open: [...asks.open, back], closed: asks.closed.filter(one => one !== shut), isFolded: false }
        return turnTo(withShown(again, section, false), { section, item: openItems(back)[0] ?? 0 })
      })
    return (
      <Box flexDirection="column">
        <Markdown text={section} />
        <Box flexDirection="row" columnGap={1}>
          <Button key="hide" label="Hide" plain onPress={() => changeAsks($, now => withShown(now, section, false))} />
          {isHeld ? null : <Button key="reopen" label="Reopen" plain onPress={reopen} />}
        </Box>
      </Box>
    )
  }

  function open(ask: Ask) {
    const { intro, items } = readSection(section)
    const { answers, footer } = controls($, e, [ask], () => '')
    return (
      <Box flexDirection="column" rowGap="lg">
        {intro ? <Markdown text={intro} /> : null}
        {items.map((item, i) => (isOpen(ask, i) ? <Box key={`item-${i}`}>{row(item, answers(ask, item, i))}</Box> : <Text key={`item-${i}`} dimColor>✓ {titleOf(item)}</Text>))}
        {footer()}
        <Box flexDirection="row">
          <Button key="dismiss" label="Dismiss" plain onPress={() => dismiss($, asks => ({ ...asks, open: asks.open.filter(one => one.section !== section) }))} />
        </Box>
      </Box>
    )
  }

  function row(item: Item, buttons: ReturnType<ReturnType<typeof controls>['answers']>) {
    const { heading, text } = drawnOf(item)
    return (
      <Box flexDirection="column" rowGap="xs">
        <Markdown text={[heading && `**${heading}**`, text].filter(part => part !== '').join('\n\n')} />
        {buttons}
      </Box>
    )
  }
}
