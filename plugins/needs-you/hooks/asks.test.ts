import { describe, expect, test } from 'claude-code/testing'

const APPLES = ['**Needs you**', '- Which apples should I buy?', '  1. Braeburn (recommended)', '  2. Russet'].join('\n')
const FENCE = ['**Needs you**', '- What colour is the garden fence going to be?', '  1. Green', '  2. Black'].join('\n')
const THREE = [
  '**Needs you**',
  '- Ship the mod?',
  '  1. Yes (recommended)',
  '  2. No',
  '- Which branch does it land on?',
  '  1. main (recommended)',
  '  2. release',
  '- Restart the Claude app.',
].join('\n')

const APP_EVENT = '<ci-monitor-event>CI passed on the pull request.</ci-monitor-event>'

/** Stands in for the engine beneath the plugin, as in register.test.ts. */
function engine(on: any) {
  const last = { text: '' }
  const submitted: string[] = []
  const filled: Array<{ text: string; mode?: string }> = []
  on('turn.complete', () => ({ text: last.text }))
  on('prompt.submit', (_$: unknown, e: any) => {
    submitted.push(e.text)
    return e
  })
  on('prompt.fill', (_$: unknown, e: any) => {
    filled.push({ text: e.text, mode: e.mode })
    return { isFilled: true, text: e.text, cursor: 0 }
  })
  on('ui.render', ($: any, e: any) => $.ui.resolve(e).Text({ children: `engine: ${e.props.text ?? ''}` }))
  return {
    submitted,
    filled,
    reply: async ($: any, text: string) => {
      last.text = text
      await $.turn.complete({ answer: text, durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer' })
    },
    say: ($: any, text: string, kind = 'composer', more = {}) => $.prompt.submit({ text, wait: false, origin: { kind }, ...more }),
  }
}

const message = ($: any, text: string) =>
  $.ui.mount({ plugin: 'needs-you', surface: 'desktop', component: 'AssistantMessage', props: { text, isFirstOfReply: true } })

const band = ($: any, surface = 'desktop', props = {}) =>
  $.ui.mount({
    plugin: 'needs-you',
    surface,
    component: 'AbovePrompt',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 20, bodyColumns: 80, scroll: { offset: 0, bodyRows: 20 }, view: {}, ...props },
  })

const labels = async (ui: any) => (await ui.findAll({ type: 'Button' })).map((b: any) => b.props.label)
const isOpen = async ($: any, reply: string) => (await (await message($, reply)).find({ type: 'Svg' }))?.props.alt === 'Claude hopping'

describe('what closes an ask', () => {
  for (const [what, kind, text] of [
    ['the pull request monitor', 'sdk', APP_EVENT],
    ['the end of side sessions', 'sdk', '<side-sessions-event>None is working now.</side-sessions-event>'],
    ['an idle notice', 'sdk', '[Cross-session idle notice] "Build" is idle now.'],
    ['a prompt the engine cannot place', 'unclassified', 'Something happened.'],
    ['a coordinator', 'coordinator', 'Carry on.'],
    ['a continuation', 'auto-continuation', 'Continue.'],
  ] as const) {
    test(`${what} leaves it open`, async ($, on) => {
      const { reply, say } = engine(on)
      await reply($, APPLES)
      await say($, text, kind)
      await reply($, 'Noted.')
      expect(await isOpen($, APPLES)).toBe(true)
    })
  }

  for (const kind of ['composer', 'bridge', 'sdk']) {
    test(`a message Rob types closes it (${kind})`, async ($, on) => {
      const { reply, say, submitted } = engine(on)
      await reply($, APPLES)
      await say($, 'the red ones', kind)
      expect(submitted).toEqual(['the red ones'])
      expect(await isOpen($, APPLES)).toBe(false)
    })
  }

  test('a slash command leaves it open', async ($, on) => {
    const { reply, say } = engine(on)
    await reply($, APPLES)
    await say($, '/compact', 'composer', { command: { name: 'compact' } })
    expect(await isOpen($, APPLES)).toBe(true)
  })

  test('Dismiss closes it and sends nothing', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, APPLES)
    await (await message($, APPLES)).press({ key: 'dismiss' })
    expect(await isOpen($, APPLES)).toBe(false)
    expect(submitted).toEqual([])
  })
})

describe('several asks', () => {
  test('a different ask leaves the earlier one open', async ($, on) => {
    const { reply, say } = engine(on)
    await reply($, APPLES)
    await say($, APP_EVENT, 'sdk')
    await reply($, FENCE)
    expect(await isOpen($, APPLES)).toBe(true)
    expect(await isOpen($, FENCE)).toBe(true)
  })

  test('the same ask in new words takes the place of the earlier one', async ($, on) => {
    const { reply } = engine(on)
    await reply($, APPLES)
    const again = '**Needs you**\n- Still open from before: which apples should I buy, Braeburn or Russet?\n  1. Braeburn\n  2. Russet'
    await reply($, again)
    expect(await isOpen($, APPLES)).toBe(false)
    expect(await isOpen($, again)).toBe(true)
  })

  // Twenty words, the first `shared` of them the same as in the other ask.
  const words = (shared: number) =>
    `**Needs you**\n- ${Array.from({ length: 20 }, (_, i) => `${i < shared ? 'same' : shared < 20 ? 'other' : 'same'}${i}`).join(' ')}`

  for (const [shared, isRepeat] of [[10, false], [11, true]] as const) {
    test(`an ask sharing ${shared} words of 20 is ${isRepeat ? '' : 'not '}the same ask`, async ($, on) => {
      const { reply } = engine(on)
      await reply($, words(20))
      await reply($, words(shared))
      expect(await isOpen($, words(20))).toBe(!isRepeat)
    })
  }

  test('keeps the eight newest', async ($, on) => {
    const { reply } = engine(on)
    const asks = ['apples', 'fences', 'gutters', 'kettles', 'ladders', 'marbles', 'napkins', 'oranges', 'pillows'].map(what => `**Needs you**\n- ${what}`)
    for (const ask of asks) await reply($, ask)
    const open: boolean[] = []
    for (const ask of asks) open.push(await isOpen($, ask))
    expect(open).toEqual([false, ...Array(8).fill(true)])
  })

  test('only the question asked again is settled in the earlier box', async ($, on) => {
    const { reply } = engine(on)
    await reply($, THREE)
    await reply($, '**Needs you**\n- Which branch does it land on, main or release?')
    const ui = await message($, THREE)
    expect(await ui.find({ type: 'Button', key: 'choice-0-0' }) !== undefined).toBe(true)
    expect(await ui.find({ type: 'Button', key: 'choice-1-0' })).toBe(undefined)
    expect(await ui.find({ type: 'Text', text: '✓ Which branch' }) !== undefined).toBe(true)
  })
})

describe('answering part of a box', () => {
  test('sends the picks made and leaves the rest open', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, THREE)
    const ui = await message($, THREE)
    await ui.press({ key: 'choice-0-1' })
    await ui.press({ key: 'send' })
    expect(submitted).toEqual(["Ship the mod?\nNo\n\n(I haven't answered the other question yet.)"])
    expect(await isOpen($, THREE)).toBe(true)
    // One decision is left, so its press answers at once.
    await ui.press({ key: 'choice-1-1' })
    expect(submitted[1]).toBe('Which branch does it land on?\nrelease')
    await ui.press({ key: 'done-2' })
    expect(submitted[2]).toBe('Restart the Claude app.\nDone')
    expect(await isOpen($, THREE)).toBe(false)
  })

  test('pressing a pick again takes it back', async ($, on) => {
    const { reply } = engine(on)
    await reply($, THREE)
    const ui = await message($, THREE)
    await ui.press({ key: 'choice-0-1' })
    await ui.press({ key: 'choice-0-1' })
    expect((await ui.find({ key: 'choice-0-1' }))?.props.label).toBe('No')
    expect(await ui.find({ key: 'send' })).toBe(undefined)
  })

  test('a typed message carries the picks and leaves the rest open', async ($, on) => {
    const { reply, say, submitted } = engine(on)
    await reply($, THREE)
    await (await message($, THREE)).press({ key: 'choice-0-0' })
    await say($, 'what is on the release branch now?')
    expect(submitted).toEqual(['Ship the mod?\nYes\n\nwhat is on the release branch now?'])
    const ui = await message($, THREE)
    expect(await ui.find({ key: 'choice-0-0' })).toBe(undefined)
    expect(await ui.find({ key: 'choice-1-0' }) !== undefined).toBe(true)
  })

  test("an app event does not carry Rob's picks", async ($, on) => {
    const { reply, say, submitted } = engine(on)
    await reply($, THREE)
    await (await message($, THREE)).press({ key: 'choice-0-0' })
    await say($, APP_EVENT, 'sdk')
    expect(submitted).toEqual([APP_EVENT])
    expect((await (await message($, THREE)).find({ key: 'choice-0-0' }))?.props.label).toBe('✓ Yes')
  })

  test('Something else puts the question in the prompt box, and answering it settles that one alone', async ($, on) => {
    const { reply, say, filled, submitted } = engine(on)
    await reply($, THREE)
    const ui = await message($, THREE)
    await ui.press({ key: 'choice-0-0' })
    await ui.press({ key: 'other-0' })
    expect(filled).toEqual([{ text: 'Ship the mod?\n', mode: 'append' }])
    await say($, 'Ship the mod?\nTomorrow')
    // His words stand in place of the pick he had made.
    expect(submitted).toEqual(['Ship the mod?\nTomorrow'])
    const after = await message($, THREE)
    expect(await after.find({ key: 'choice-0-0' })).toBe(undefined)
    expect(await after.find({ key: 'choice-1-0' }) !== undefined).toBe(true)
  })

  test('Explain asks once and leaves the question open', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, APPLES)
    const ui = await message($, APPLES)
    await Promise.allSettled([ui.press({ key: 'explain-0' }), ui.press({ key: 'explain-0' })])
    expect(submitted).toEqual(["Can you explain this more simply before I answer it? I haven't decided yet.\n\nWhich apples should I buy?"])
    expect(await isOpen($, APPLES)).toBe(true)
    await reply($, 'Braeburns keep longer.')
    expect(await (await message($, APPLES)).find({ key: 'explain-0' }) !== undefined).toBe(true)
  })

  test('accepts every recommended choice in one press, and leaves actions open', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, THREE)
    await (await message($, THREE)).press({ key: 'accept' })
    expect(submitted).toEqual(['Ship the mod?\nYes\n\nWhich branch does it land on?\nmain'])
    expect(await labels(await message($, THREE))).toEqual(['Done', 'Explain', 'Dismiss'])
  })

  test('a pick already made stands when the rest are accepted', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, THREE)
    const ui = await message($, THREE)
    await ui.press({ key: 'choice-0-1' })
    await ui.press({ key: 'accept' })
    expect(submitted).toEqual(['Ship the mod?\nNo\n\nWhich branch does it land on?\nmain'])
  })

  test('offers no accept-all once every decision is picked', async ($, on) => {
    const { reply } = engine(on)
    await reply($, THREE)
    const ui = await message($, THREE)
    await ui.press({ key: 'choice-0-0' })
    expect((await ui.find({ key: 'accept' }))?.props.label).toBe('Send, with recommended for the rest')
    await ui.press({ key: 'choice-1-0' })
    expect(await ui.find({ key: 'accept' })).toBe(undefined)
  })

  test('two quick presses of accept-all send once', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, THREE)
    const ui = await message($, THREE)
    await Promise.allSettled([ui.press({ key: 'accept' }), ui.press({ key: 'accept' })])
    expect(submitted).toHaveLength(1)
  })

  test('a Done waiting to be sent goes with the last decision', async ($, on) => {
    const { reply, submitted } = engine(on)
    const text = `${APPLES}\n- Water the plants.`
    await reply($, text)
    const ui = await message($, text)
    await ui.press({ key: 'done-1' })
    await ui.press({ key: 'choice-0-0' })
    expect(submitted).toEqual([])
    await ui.press({ key: 'send' })
    expect(submitted).toEqual(['Which apples should I buy?\nBraeburn\n\nWater the plants.\nDone'])
  })

  test('offers no accept-all when a decision has no recommendation', async ($, on) => {
    const { reply } = engine(on)
    const text = `${APPLES}\n- And the fence colour?\n  1. Green\n  2. Black`
    await reply($, text)
    expect(await (await message($, text)).find({ key: 'accept' })).toBe(undefined)
  })
})

describe('above the prompt', () => {
  const buttons = async ($: any, surface = 'desktop', props = {}) => labels(await band($, surface, props))

  test('draws nothing while the box is at the foot of the transcript', async ($, on) => {
    const { reply } = engine(on)
    expect(await buttons($)).toEqual([])
    await reply($, APPLES)
    expect(await buttons($)).toEqual([])
  })

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile']) {
    test(`draws an ask a later reply has pushed up (${surface})`, async ($, on) => {
      const { reply, say } = engine(on)
      await reply($, APPLES)
      await say($, APP_EVENT, 'sdk')
      await reply($, 'CI is green.')
      expect(await buttons($, surface)).toEqual(['Hide', 'Braeburn', 'Russet', 'Something else', 'Explain', 'Dismiss'])
    })
  }

  test('draws an ask that opens a long reply', async ($, on) => {
    const { reply } = engine(on)
    await reply($, `${APPLES}\n\n${'The rest of the report goes on. '.repeat(30)}`)
    expect(await buttons($)).toContain('Braeburn')
  })

  for (const [length, isDrawn] of [[600, false], [601, true]] as const) {
    test(`${length} characters under the section ${isDrawn ? 'push' : 'do not push'} the box up`, async ($, on) => {
      const { reply } = engine(on)
      await reply($, `${APPLES}\n\n${'x'.repeat(length)}`)
      expect((await buttons($)).length > 0).toBe(isDrawn)
    })
  }

  test('draws an ask that a different one has pushed up', async ($, on) => {
    const { reply } = engine(on)
    await reply($, APPLES)
    await (await message($, APPLES)).press({ key: 'explain-0' })
    await reply($, FENCE)
    expect(await buttons($)).toEqual(['Hide', 'Braeburn', 'Russet', 'Something else', 'Explain', 'Dismiss'])
  })

  test('a new ask ends the offer to reopen the last ones', async ($, on) => {
    const { reply, say } = engine(on)
    await reply($, APPLES)
    await say($, 'can you catch me up?')
    await reply($, FENCE)
    await (await message($, FENCE)).press({ key: 'choice-0-0' })
    expect(await buttons($)).toEqual([])
  })

  test('an answer there settles the box in the transcript', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, APPLES)
    await reply($, 'CI is green.')
    await (await band($)).press({ key: '0-choice-0-1' })
    expect(submitted).toEqual(['Which apples should I buy?\nRusset'])
    expect(await isOpen($, APPLES)).toBe(false)
    expect(await buttons($)).toEqual([])
  })

  test('folds to one line, and a new ask unfolds it', async ($, on) => {
    const { reply } = engine(on)
    await reply($, APPLES)
    await reply($, 'CI is green.')
    await (await band($)).press({ key: 'fold' })
    expect(await buttons($)).toEqual(['Show'])
    await reply($, FENCE)
    expect(await buttons($)).toContain('Braeburn')
  })

  test('stays out of the way of a survey and of an agent transcript', async ($, on) => {
    const { reply } = engine(on)
    await reply($, APPLES)
    await reply($, 'CI is green.')
    expect(await buttons($, 'desktop', { hasSurvey: true })).toEqual([])
    expect(await buttons($, 'desktop', { view: { agentId: 'a1' } })).toEqual([])
  })

  test('an ask closed by a typed message can be reopened until the next one', async ($, on) => {
    const { reply, say } = engine(on)
    await reply($, APPLES)
    await say($, 'can you catch me up?')
    const ui = await band($)
    expect(await ui.find({ type: 'Text', text: 'Your message closed 1 question.' }) !== undefined).toBe(true)
    await ui.press({ key: 'reopen' })
    expect(await isOpen($, APPLES)).toBe(true)
    await say($, 'braeburn')
    await say($, 'thanks')
    expect(await buttons($)).toEqual([])
  })
})

describe('a settled box', () => {
  test('reopens with its buttons', async ($, on) => {
    engine(on)
    const ui = await message($, APPLES)
    expect(await labels(ui)).toEqual(['Reopen'])
    await ui.press({ key: 'reopen' })
    expect(await labels(ui)).toEqual(['Braeburn', 'Russet', 'Something else', 'Explain', 'Dismiss'])
  })
})

describe('kept with the conversation', () => {
  test('every write of the asks lasts', async ($, on) => {
    const { reply, say } = engine(on)
    const lasts: unknown[] = []
    on('state.set', (_$: unknown, e: any, next: any) => {
      lasts.push(e.lasts)
      return next(e)
    })
    await reply($, APPLES)
    await (await message($, APPLES)).press({ key: 'explain-0' })
    await say($, 'braeburn')
    expect(lasts).toEqual(['transcript', 'transcript', 'transcript'])
  })
})

describe('the closing line', () => {
  test('is asked for in the system prompt', async ($, on) => {
    engine(on)
    on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'Hello.', scope: 'shared' }] }))
    const { sections } = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: ['desktop'], tools: [], outputStyle: null, traits: [] } as any)
    expect(sections.map((s: any) => s.id)).toEqual(['intro', 'needs-you:closer'])
    expect(sections[1]?.text).toContain('\nOver to you?\n')
  })

  test('is hidden from a reply with a section, whose box still opens', async ($, on) => {
    const { reply } = engine(on)
    const text = `${APPLES}\n\nThe shop shuts at six.\n\nOver to you?`
    await reply($, text)
    expect(await isOpen($, text)).toBe(true)
    const drawn = (await (await message($, text)).findAll({ type: 'Markdown' })).map((m: any) => m.text)
    expect(drawn).toEqual(['- Which apples should I buy?', 'The shop shuts at six.'])
  })

  test('is hidden when it follows the section directly', async ($, on) => {
    const { reply } = engine(on)
    await reply($, `${APPLES}\nOver to you?`)
    expect(await isOpen($, APPLES)).toBe(true)
  })

  test('is hidden from a reply with no section', async ($, on) => {
    engine(on)
    const ui = await message($, 'They keep longer.\n\nOver to you?')
    expect((await ui.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine: They keep longer.')
  })

  test('the words inside a sentence are left alone', async ($, on) => {
    engine(on)
    const ui = await message($, 'Shall I hand it over to you?')
    expect((await ui.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine: Shall I hand it over to you?')
  })
})

describe('reading a decision', () => {
  test('a list at the margin is a decision when it carries a recommendation', async ($, on) => {
    const { reply } = engine(on)
    const text = '**Needs you**\nShip it?\n\n1. Yes (recommended)\n2. No'
    await reply($, text)
    expect(await labels(await message($, text))).toEqual(['Yes', 'No', 'Something else', 'Explain', 'Dismiss'])
  })

  test('bullets inside a code block are not items', async ($, on) => {
    const { reply } = engine(on)
    const text = '**Needs you**\nAdd this to the file:\n\n```yaml\n- one\n- two\n```'
    await reply($, text)
    expect(await labels(await message($, text))).toEqual(['Done', 'Explain', 'Dismiss'])
  })

  test('a list of the things asked about is not a list of choices', async ($, on) => {
    const { reply } = engine(on)
    const text = '**Needs you**\nFor each of these, do you want it?\n\n1. The pace range (recommended)\n2. The briefing'
    await reply($, text)
    expect(await labels(await message($, text))).toEqual(['Answer', 'Explain', 'Dismiss'])
  })
})
