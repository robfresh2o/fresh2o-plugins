import { describe, expect, mock, test } from 'claude-code/testing'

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
  const draft = { text: '', isShut: false }
  on('prompt.read', () => ({ value: { text: draft.text, cursor: 0 } }))
  on('prompt.fill', (_$: unknown, e: any) => {
    filled.push({ text: e.text, mode: e.mode })
    return { isFilled: !draft.isShut, text: e.text, cursor: 0 }
  })
  on('ui.render', ($: any, e: any) => $.ui.resolve(e).Text({ children: `engine: ${e.props.text ?? ''}` }))
  return {
    last,
    submitted,
    filled,
    draft,
    reply: async ($: any, text: string) => {
      last.text = text
      await $.turn.complete({ answer: text, durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer' })
    },
    say: ($: any, text: string, kind = 'composer', more = {}) => $.prompt.submit({ text, wait: false, origin: { kind }, ...more }),
  }
}

/** The reply's own box, on a surface that draws it with its buttons while it is open. */
const message = ($: any, text: string, surface = 'mobile') =>
  $.ui.mount({ plugin: 'needs-you', surface, component: 'AssistantMessage', props: { text, isFirstOfReply: true } })

const band = ($: any, surface = 'desktop', props = {}) =>
  $.ui.mount({
    plugin: 'needs-you',
    surface,
    component: 'AbovePrompt',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 20, bodyColumns: 80, scroll: { offset: 0, bodyRows: 20 }, view: {}, ...props },
  })

const labels = async (ui: any) => (await ui.findAll({ type: 'Button' })).map((b: any) => b.props.label)
/** Presses a button above the prompt by the words on it. */
const pressAbove = async (ui: any, label: string) => ui.press({ key: (await ui.findAll({ type: 'Button' })).find((b: any) => b.props.label === label)?.props.key })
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

  test('the same ask word for word takes the place of the earlier one, whichever choice is recommended', async ($, on) => {
    const { reply } = engine(on)
    const again = `Morning.\n\n${APPLES.replace(' (recommended)', '').replace('Russet', 'Russet (recommended)')}\n- And one more thing to do.`
    await reply($, `${APPLES}\n- Water the plants.`)
    await reply($, again)
    expect(await labels(await message($, `${APPLES}\n- Water the plants.`))).toEqual(['Done', 'Explain', 'Dismiss'])
  })

  for (const [first, second] of [
    ['Merge PR #7?', 'Merge PR #8?'],
    ['Restart the Claude app.', 'Restart the Stream Deck app.'],
    ['Delete the old staging database?', 'Delete the old staging bucket?'],
    ['Approve the iOS release notes?', 'Approve the Android release notes?'],
    ['Should I merge it for you now, or would you like to have a look at the deck first?', 'Should I merge it for you now, or would you like to have a look at the phone first?'],
    ['Merge the login fix into main?', 'Merge it?'],
    ['Turn on the freezer alarm?', 'Turn off the freezer alarm?'],
    ['Delete the staging database?', 'Delete the staging database backups?'],
    ['When should I ship the beta?', 'Who should I ship the beta to?'],
    ['Is this the right purpose for the next block page?', 'What should I do next?'],
    ['Which apples should I buy?', 'It is still open whether to buy apples. Which should I buy?'],
    ['PR 48 edits the root file, and that needs your approval before anything merges today. Approve it?', 'PR 51 edits the root file, and that needs your approval before anything merges today. Approve it?'],
  ] as const) {
    test(`a like but different ask leaves the earlier one open: ${second}`, async ($, on) => {
      const { reply } = engine(on)
      const ask = (text: string) => `**Needs you**\n- ${text}\n  1. Yes (recommended)\n  2. No`
      await reply($, ask(first))
      await reply($, ask(second))
      expect(await isOpen($, ask(first))).toBe(true)
    })
  }

  test('bold and line breaks do not make it a different ask', async ($, on) => {
    const { reply } = engine(on)
    const first = '**Needs you**\n- Restart the Claude app when you have a minute.'
    await reply($, first)
    await reply($, '**Needs you**\n- **Restart the Claude app** when\n  you have a minute.')
    expect(await isOpen($, first)).toBe(false)
  })

  test('the same question with other choices is a different ask', async ($, on) => {
    const { reply } = engine(on)
    const other = '**Needs you**\n- Which apples should I buy?\n  1. Cox\n  2. Gala'
    await reply($, APPLES)
    await reply($, other)
    expect(await isOpen($, APPLES)).toBe(true)
  })

  test('an action in other words is a different ask', async ($, on) => {
    const { reply } = engine(on)
    await reply($, '**Needs you**\n- Run this:\n\n  ```\n  one\n  ```')
    await reply($, '**Needs you**\n- Run this:\n\n  ```\n  two\n  ```')
    expect(await isOpen($, '**Needs you**\n- Run this:\n\n  ```\n  one\n  ```')).toBe(true)
  })

  for (const [lead, isRepeat] of [
    ['', true],
    ['Still open: ', true],
    ['**Still open:** ', true],
    ['Still open from my last message: ', true],
    ['Still open. ', true],
    ['Not sure: ', false],
  ] as const) {
    test(`the same question after "${lead}" ${isRepeat ? 'takes the place of' : 'leaves open'} the earlier one`, async ($, on) => {
      const { reply } = engine(on)
      await reply($, APPLES)
      await reply($, `**Needs you**\n- One more thing.\n${APPLES.split('\n').slice(1).join('\n').replace('- W', `- ${lead}${lead ? 'w' : 'W'}`)}`)
      expect(await isOpen($, APPLES)).toBe(!isRepeat)
    })
  }

  test('"Still open" in other words leaves both open, and never closes another', async ($, on) => {
    const { reply, say } = engine(on)
    const header = '**Needs you**\n- Which colour should the header be?\n  1. Red\n  2. Blue\n- Which size should the header be?\n  1. Big\n  2. Small'
    await reply($, header)
    await say($, 'Which colour should the header be? what did we use before?')
    await reply($, '**Needs you**\n- Still open: which colour should the header be?\n  1. Red\n  2. Blue')
    expect(await (await message($, header)).find({ key: 'choice-1-0' }) !== undefined).toBe(true)
  })

  test('answering one ask leaves the same places in another open', async ($, on) => {
    const { reply } = engine(on)
    const two = `${FENCE}\n- Water the plants.`
    await reply($, two)
    await reply($, THREE)
    await (await message($, THREE)).press({ key: 'accept' })
    expect(await labels(await message($, two))).toEqual(['Green', 'Black', 'Something else', 'Explain', 'Done', 'Explain', 'Dismiss'])
  })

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
    await reply($, '**Needs you**\n- Still open: which branch does it land on?\n  1. main\n  2. release')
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

  test('an answered question is drawn without its markup', async ($, on) => {
    const { reply } = engine(on)
    const text = '**Needs you**\n- **Name.** Is `**bold**` [right](https://example.com)?\n  1. Yes\n  2. No\n- Restart it.'
    await reply($, text)
    const ui = await message($, text)
    await ui.press({ key: 'choice-0-0' })
    expect(await ui.find({ type: 'Text', text: '✓ Name. Is **bold** right?' }) !== undefined).toBe(true)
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

  test('Something else starts a new paragraph after what is already typed', async ($, on) => {
    const { reply, filled, draft } = engine(on)
    draft.text = 'Which one was first?'
    await reply($, APPLES)
    await (await message($, APPLES)).press({ key: 'other-0' })
    expect(filled).toEqual([{ text: '\n\nWhich apples should I buy?\n', mode: 'append' }])
  })

  test('Something else says when the prompt box cannot take the question', async ($, on) => {
    const { reply, draft } = engine(on)
    const toasts: string[] = []
    on('ui.toast', (_$: unknown, e: any) => {
      toasts.push(e.text)
      return { value: undefined }
    })
    draft.isShut = true
    await reply($, APPLES)
    await (await message($, APPLES)).press({ key: 'other-0' })
    expect(toasts).toEqual(['The prompt box could not take the question.'])
  })

  test('a quoted question is known whatever its spacing', async ($, on) => {
    const { reply, say } = engine(on)
    await reply($, THREE)
    await say($, '> Which branch does\n  it land on?'.replace('> ', '') + '\nrelease')
    const ui = await message($, THREE)
    expect(await ui.find({ key: 'choice-1-0' })).toBe(undefined)
    expect(await ui.find({ key: 'choice-0-0' }) !== undefined).toBe(true)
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

  test('accept-all goes by the picks as they stand when it is pressed with one', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, THREE)
    const ui = await message($, THREE)
    await Promise.allSettled([ui.press({ key: 'choice-0-1' }), ui.press({ key: 'accept' })])
    expect(submitted).toEqual(['Ship the mod?\nNo\n\nWhich branch does it land on?\nmain'])
  })

  test('send goes by the picks as they stand when it is pressed with one', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, THREE)
    const ui = await message($, THREE)
    await ui.press({ key: 'choice-0-1' })
    await Promise.allSettled([ui.press({ key: 'choice-1-1' }), ui.press({ key: 'send' })])
    expect(submitted).toEqual(['Ship the mod?\nNo\n\nWhich branch does it land on?\nrelease'])
  })

  test('two quick presses on the last decision send once while an action is open', async ($, on) => {
    const { reply, submitted } = engine(on)
    const text = `${APPLES}\n- Water the plants.`
    await reply($, text)
    const ui = await message($, text)
    await Promise.allSettled([ui.press({ key: 'choice-0-0' }), ui.press({ key: 'choice-0-1' })])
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
  const ONE = ['Hide', 'Braeburn', 'Russet', 'Something else', 'Explain', 'Dismiss']
  const buttons = async ($: any, surface = 'desktop', props = {}) => labels(await band($, surface, props))

  test('draws nothing until something is asked', async ($, on) => {
    const { reply } = engine(on)
    await reply($, 'CI is green.')
    expect(await buttons($)).toEqual([])
  })

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile']) {
    test(`draws an ask as soon as it is put, and through later replies (${surface})`, async ($, on) => {
      const { reply, say } = engine(on)
      await reply($, APPLES)
      expect(await buttons($, surface)).toEqual(ONE)
      await say($, APP_EVENT, 'sdk')
      await reply($, 'CI is green.')
      expect(await buttons($, surface)).toEqual(ONE)
    })
  }

  test('a new reply lets Explain be pressed again on an earlier ask', async ($, on) => {
    const { reply } = engine(on)
    await reply($, APPLES)
    await (await message($, APPLES)).press({ key: 'explain-0' })
    expect(await buttons($)).not.toContain('Explain')
    await reply($, FENCE)
    expect(await buttons($)).toContain('Explain')
  })

  for (const surface of ['desktop', 'terminal']) {
    test(`the reply holds a line in place of the open box, and the box once it is settled (${surface})`, async ($, on) => {
      const { reply } = engine(on)
      const text = `Morning.\n\n${THREE}\n\nThe rest of the report.`
      await reply($, text)
      const ui = await message($, text, surface)
      const texts = async () => (await ui.findAll({ type: 'Text' })).map((one: any) => one.text)
      const markdown = async () => (await ui.findAll({ type: 'Markdown' })).map((one: any) => one.text)
      expect(await texts()).toEqual(['Needs you', '3 things, above the prompt box'])
      expect(await markdown()).toEqual(['Morning.', 'The rest of the report.'])
      expect(await labels(ui)).toEqual([])
      await pressAbove(await band($), 'Dismiss')
      expect(await texts()).toContain('2 things, above the prompt box')
      await pressAbove(await band($), 'Dismiss')
      await pressAbove(await band($), 'Dismiss')
      expect(await markdown()).toContain(THREE.split('\n').slice(1).join('\n'))
      expect(await labels(ui)).toEqual(['Reopen'])
    })
  }

  for (const surface of ['mobile', 'vscode']) {
    test(`the reply keeps the box and its buttons (${surface})`, async ($, on) => {
      const { reply } = engine(on)
      await reply($, APPLES)
      expect(await labels(await message($, APPLES, surface))).toEqual(['Braeburn', 'Russet', 'Something else', 'Explain', 'Dismiss'])
    })
  }

  test('the terminal draws a mark in place of the creature', async ($, on) => {
    const { reply } = engine(on)
    await reply($, APPLES)
    expect(await words(await band($, 'terminal'))).toContain('▲')
    expect(await words(await band($))).not.toContain('▲')
  })

  test('no two rows of buttons are closer than md, which is what the desktop app needs to part them', async ($, on) => {
    const { reply } = engine(on)
    await reply($, THREE)
    await pressAbove(await band($), 'Yes')
    for (const ui of [await band($), await message($, THREE)]) {
      const boxes = await ui.findAll({ type: 'Box' })
      const holds = (node: any): boolean => node?.type === 'Button' || (node?.children ?? []).some(holds)
      const wraps = boxes.filter((one: any) => one.props.flexWrap === 'wrap')
      expect(wraps.length).toBeGreaterThan(1)
      expect(wraps.map((one: any) => one.props.rowGap)).toEqual(wraps.map(() => 'md'))
      const isRow = (node: any) => node?.type === 'Box' && node.props.flexWrap === 'wrap'
      const last = boxes.filter((one: any) => one.props.flexDirection === 'column' && isRow((one.children ?? []).at(-1)) && one.children.filter(holds).length > 1)
      expect(last.length).toBeGreaterThan(0)
      for (const one of last) expect(['md', 'lg']).toContain(one.props.rowGap)
    }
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
    await pressAbove(await band($), 'Russet')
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

  test('a second press on a button that has gone does not land on the next box', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, APPLES)
    await reply($, FENCE)
    await reply($, 'CI is green.')
    const ui = await band($)
    const key = (await ui.findAll({ type: 'Button' })).find((b: any) => b.props.label === 'Russet')?.props.key
    await ui.press({ key })
    await Promise.allSettled([ui.press({ key })])
    expect(submitted).toEqual([])
    expect((await (await message($, FENCE)).find({ key: 'choice-0-1' }))?.props.label).toBe('Black')
  })

  const words = async (ui: any) => (await ui.findAll({ type: 'Text' })).map((one: any) => one.text).filter((text: string) => text !== 'engine: ')

  test('shows one question at a time, and a pick goes on to the next without one', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, THREE)
    await reply($, 'CI is green.')
    const ui = await band($)
    expect(await words(ui)).toEqual(['Needs you', '1 of 3', 'Ship the mod?'])
    await pressAbove(ui, 'No')
    expect(await words(ui)).toEqual(['Needs you', '2 of 3', 'Which branch does it land on?', 'Or type a message, and your picks go with it.'])
    await pressAbove(ui, 'main')
    expect(await words(ui)).toContain('Restart the Claude app.')
    await pressAbove(ui, 'Done')
    // With everything picked it is back at the first, and nothing has gone yet.
    expect(await words(ui)).toContain('1 of 3')
    expect(await labels(ui)).toContain('✓ No')
    expect(submitted).toEqual([])
    await pressAbove(ui, 'Send answers')
    expect(submitted).toEqual(['Ship the mod?\nNo\n\nWhich branch does it land on?\nmain\n\nRestart the Claude app.\nDone'])
  })

  test('Back and Next turn through the questions and round again', async ($, on) => {
    const { reply } = engine(on)
    await reply($, THREE)
    await reply($, 'CI is green.')
    const ui = await band($)
    const seen: string[] = []
    for (const key of ['next', 'next', 'next', 'back', 'back']) {
      await ui.press({ key })
      seen.push((await words(ui))[1])
    }
    expect(seen).toEqual(['2 of 3', '3 of 3', '1 of 3', '3 of 3', '2 of 3'])
  })

  test('taking a pick back stays on its question', async ($, on) => {
    const { reply } = engine(on)
    await reply($, THREE)
    await reply($, 'CI is green.')
    const ui = await band($)
    await ui.press({ key: 'next' })
    await pressAbove(ui, 'release')
    expect(await words(ui)).toContain('3 of 3')
    await ui.press({ key: 'back' })
    await pressAbove(ui, '✓ release')
    expect(await words(ui)).toContain('2 of 3')
    expect(await labels(ui)).toContain('release')
  })

  test('a new ask leaves the question being read where it is', async ($, on) => {
    const { reply } = engine(on)
    await reply($, THREE)
    await reply($, 'CI is green.')
    await (await band($)).press({ key: 'next' })
    await reply($, FENCE)
    expect(await words(await band($))).toEqual(['Needs you', '2 of 4', 'Which branch does it land on?'])
  })

  const FOUR = `**Needs you**\n${['One', 'Two', 'Three', 'Four'].map(name => `- ${name}?\n  1. Yes\n  2. No`).join('\n')}`

  test('a pick goes on past a question that was skipped, and comes round to it last', async ($, on) => {
    const { reply } = engine(on)
    await reply($, FOUR)
    await reply($, 'CI is green.')
    const ui = await band($)
    await ui.press({ key: 'next' })
    const seen: string[] = []
    for (let i = 0; i < 3; i++) {
      await pressAbove(ui, 'Yes')
      seen.push((await words(ui))[2])
    }
    expect(seen).toEqual(['Three?', 'Four?', 'One?'])
  })

  test('Dismiss goes on to the next question, and a second press does not take that one', async ($, on) => {
    const { reply } = engine(on)
    await reply($, FOUR)
    await reply($, 'CI is green.')
    const ui = await band($)
    await ui.press({ key: 'next' })
    const key = (await ui.findAll({ type: 'Button' })).find((b: any) => b.props.label === 'Dismiss')?.props.key
    await ui.press({ key })
    await Promise.allSettled([ui.press({ key })])
    expect(await words(ui)).toEqual(['Needs you', '2 of 3', 'Three?'])
  })

  test('a pick goes on past a question that has one already', async ($, on) => {
    const { reply } = engine(on)
    await reply($, FOUR)
    await (await message($, FOUR)).press({ key: 'choice-1-0' })
    await reply($, 'CI is green.')
    const ui = await band($)
    await pressAbove(ui, 'Yes')
    expect(await words(ui)).toContain('Three?')
  })

  test('starts at the first question without a pick', async ($, on) => {
    const { reply } = engine(on)
    await reply($, FOUR)
    await (await message($, FOUR)).press({ key: 'choice-0-0' })
    await reply($, 'CI is green.')
    expect(await words(await band($))).toContain('Two?')
  })

  test('a lead-in line alone is reason to offer More', async ($, on) => {
    const { reply } = engine(on)
    await reply($, '**Needs you**\nPR 7 deletes the old table.\n- Merge it?\n  1. Yes\n  2. No')
    await reply($, 'CI is green.')
    expect(await buttons($)).toContain('More')
  })

  test('accept-all says how many it answers', async ($, on) => {
    const { reply } = engine(on)
    await reply($, THREE)
    await reply($, 'CI is green.')
    expect(await buttons($)).toContain('Accept all 2 recommended')
  })

  test('a pick in the reply does not turn the question above the prompt', async ($, on) => {
    const { reply } = engine(on)
    await reply($, FOUR)
    await reply($, 'CI is green.')
    await (await band($)).press({ key: 'next' })
    await (await message($, FOUR)).press({ key: 'choice-3-0' })
    expect(await words(await band($))).toContain('Two?')
  })

  test('the next question opens cut after one shown in full, and taking a pick back leaves it in full', async ($, on) => {
    const { reply } = engine(on)
    await reply($, `**Needs you**\n- See [one](https://example.com). One?\n  1. Yes\n  2. No\n- See [two](https://example.com). Two?\n  1. Yes\n  2. No`)
    await reply($, 'CI is green.')
    const ui = await band($)
    await pressAbove(ui, 'More')
    await pressAbove(ui, 'Yes')
    expect(await labels(ui)).toContain('More')
    await pressAbove(ui, 'Back')
    await pressAbove(ui, 'More')
    await pressAbove(ui, '✓ Yes')
    expect(await labels(ui)).toContain('Less')
  })

  test('More draws the line that leads in to the questions, and a link in a choice', async ($, on) => {
    const { reply } = engine(on)
    await reply($, '**Needs you**\nPR 7 deletes the old table.\n- Merge it?\n  1. Yes, as [planned](https://example.com)\n  2. No')
    await reply($, 'CI is green.')
    const ui = await band($)
    expect(await ui.findAll({ type: 'Markdown' })).toEqual([])
    await pressAbove(ui, 'More')
    expect((await ui.findAll({ type: 'Markdown' })).map((one: any) => one.text)).toEqual([
      'PR 7 deletes the old table.',
      '- Merge it?\n  1. Yes, as [planned](https://example.com)\n  2. No',
    ])
  })

  test('picks from several boxes go in one message', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, APPLES)
    await reply($, FENCE)
    await reply($, 'CI is green.')
    const ui = await band($)
    await pressAbove(ui, 'Russet')
    expect(submitted).toEqual([])
    await pressAbove(ui, 'Green')
    await pressAbove(ui, 'Send answers')
    expect(submitted).toEqual(['Which apples should I buy?\nRusset\n\nWhat colour is the garden fence going to be?\nGreen'])
    expect(await buttons($)).toEqual([])
  })

  test('sending some says how many are left across the boxes', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, APPLES)
    await reply($, THREE)
    await reply($, 'CI is green.')
    const ui = await band($)
    await pressAbove(ui, 'Russet')
    await pressAbove(ui, 'Send 1 of 4')
    expect(submitted).toEqual(["Which apples should I buy?\nRusset\n\n(I haven't answered the other 2 questions yet.)"])
  })

  test('Dismiss there takes away the question shown and no other', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, THREE)
    await reply($, 'CI is green.')
    const ui = await band($)
    await ui.press({ key: 'next' })
    await pressAbove(ui, 'Dismiss')
    expect(await labels(await message($, THREE))).toEqual(['Yes', 'No', 'Something else', 'Explain', 'Done', 'Explain', 'Dismiss'])
    expect(submitted).toEqual([])
  })

  test('long choices are listed one to a line beside numbered buttons', async ($, on) => {
    const { reply } = engine(on)
    await reply($, `**Needs you**\n- Which way?\n  1. **Rewrite** ${'x'.repeat(40)} (recommended)\n  2. Leave it`)
    await reply($, 'CI is green.')
    const ui = await band($)
    expect((await ui.findAll({ type: 'Text' })).slice(1, 4).map((one: any) => [one.text, one.props.maxLines])).toEqual([
      ['Which way?', 3],
      [`1. Rewrite ${'x'.repeat(40)} (recommended)`, 1],
      ['2. Leave it', 1],
    ])
    expect(await labels(ui)).toEqual(['Hide', '1', '2', 'Something else', 'Explain', 'Dismiss'])
  })

  for (const [length, isCut] of [[240, false], [241, true]] as const) {
    test(`a question of ${length} characters is ${isCut ? 'cut to how it opens and what it asks' : 'drawn whole'}`, async ($, on) => {
      const { reply } = engine(on)
      const asks = 'Shall I ship `it`? See [the plan](https://example.com/a?b=c). **Now** or later?'
      const plain = 'Shall I ship it? See the plan. Now or later?'
      const context = `It is late. ${'x'.repeat(length - plain.length - 14)}. `
      await reply($, `**Needs you**\n- ${context}${asks}\n  1. Now\n  2. Later`)
      await reply($, 'CI is green.')
      expect(await words(await band($, 'desktop', { bodyColumns: 400 }))).toContain(isCut ? `${context}… Shall I ship it? Now or later?` : context + plain)
    })
  }

  test('a long action with no question in it is drawn from its start', async ($, on) => {
    const { reply } = engine(on)
    const text = `Restart the app. ${'Then wait a while. '.repeat(20)}`.trim()
    await reply($, `**Needs you**\n- ${text}`)
    await reply($, 'CI is green.')
    expect(await words(await band($))).toContain(text)
  })

  test('a link inside bold loses its address', async ($, on) => {
    const { reply } = engine(on)
    await reply($, '**Needs you**\n- **Is [the page](https://example.com) ready?**')
    await reply($, 'CI is green.')
    expect(await words(await band($))).toContain('Is the page ready?')
  })

  test('an action is drawn without its code block', async ($, on) => {
    const { reply } = engine(on)
    await reply($, '**Needs you**\n- Run this:\n  ```bash\n  make it so\n  ```')
    await reply($, 'CI is green.')
    expect(await words(await band($))).toEqual(['Needs you', 'Run this:'])
  })

  test('More draws all of a question, Less cuts it again, and turning starts afresh', async ($, on) => {
    const { reply } = engine(on)
    const context = 'The build is slow because of the cache. '.repeat(8)
    await reply($, `**Needs you**\n- ${context}Shall I clear it?\n  1. Yes\n  2. No\n\n  It takes a minute.\n- And the logs?\n  1. Yes\n  2. No`)
    await reply($, 'CI is green.')
    const ui = await band($, 'desktop', { bodyColumns: 120 })
    const markdown = async () => (await ui.findAll({ type: 'Markdown' })).map((one: any) => one.text)
    const cut = `${'The build is slow because of the cache. '.repeat(5)}… Shall I clear it?`
    expect(await words(ui)).toContain(cut)
    expect(await markdown()).toEqual([])
    await pressAbove(ui, 'More')
    expect(await markdown()).toEqual([`- ${context}Shall I clear it?`, 'It takes a minute.'])
    expect(await words(ui)).not.toContain(cut)
    await pressAbove(ui, 'Less')
    expect(await markdown()).toEqual([])
    await pressAbove(ui, 'More')
    await pressAbove(ui, 'Next')
    expect(await labels(ui)).not.toContain('Less')
    await pressAbove(ui, 'Back')
    expect(await labels(ui)).toContain('More')
  })

  test('More lists long choices once', async ($, on) => {
    const { reply } = engine(on)
    await reply($, `**Needs you**\n- Which way?\n  1. ${'y'.repeat(80)}\n  2. Leave it`)
    await reply($, 'CI is green.')
    const ui = await band($)
    await pressAbove(ui, 'More')
    expect(await words(ui)).toEqual(['Needs you'])
    expect((await ui.find({ type: 'Markdown' }))?.text).toBe(`- Which way?\n  1. ${'y'.repeat(80)}\n  2. Leave it`)
  })

  test('Next turns to the same place in another box', async ($, on) => {
    const { reply } = engine(on)
    await reply($, APPLES)
    await reply($, FENCE)
    await reply($, 'CI is green.')
    const ui = await band($)
    await ui.press({ key: 'next' })
    expect(await words(ui)).toContain('What colour is the garden fence going to be?')
  })

  test('a choice on its own button is not cut, however narrow the window', async ($, on) => {
    const { reply } = engine(on)
    await reply($, `**Needs you**\n- Which?\n  1. ${'y'.repeat(35)}\n  2. B`)
    await reply($, 'CI is green.')
    expect(await buttons($, 'desktop', { bodyColumns: 40 })).not.toContain('More')
  })

  const x = (length: number) => 'x'.repeat(length)
  // The drawing is 80 columns, 72 of them beside the creature.
  for (const [what, text, isOffered] of [
    ['a short question', 'Ship it?', false],
    ['three full lines', `${x(72)} ${x(72)} ${x(71)}?`, false],
    ['a character over three lines', `${x(72)} ${x(72)} ${x(72)}?`, true],
    ['words that break into a fourth line', `${x(40)} ${x(40)} ${x(40)} ${x(40)}?`, true],
    ['four words that fill two lines but for the spaces', `${x(36)} ${x(36)} ${x(36)} ${x(36)}?`, true],
    ['one long word on three lines', `${x(215)}?`, false],
    ['one long word on four lines', `${x(216)}?`, true],
    ['a note under the choices', 'Ship it?\n  1. Yes\n  2. No\n\n  Either works.', true],
    ['a code block', 'Run this:\n  ```\n  one\n  ```', true],
    ['steps', 'Restart it:\n  1. Quit.\n  2. Open.', true],
    ['bold and code', '**Read** `plan.md`.', false],
    ['a link', 'Read [the plan](https://example.com).', true],
    ['a link in a choice', 'Which?\n  1. [This](https://example.com)\n  2. That', true],
    ['choices that fit a line each', `Which?\n  1. ${x(69)}\n  2. ${x(55)} (recommended)`, false],
    ['a choice over a line', `Which?\n  1. ${x(70)}\n  2. B`, true],
    ['a recommended choice over a line', `Which?\n  1. ${x(56)} (recommended)\n  2. B`, true],
  ] as const) {
    test(`${isOffered ? 'offers' : 'does not offer'} More for ${what}`, async ($, on) => {
      const { reply } = engine(on)
      await reply($, `**Needs you**\n- ${text}`)
      await reply($, 'CI is green.')
      expect((await buttons($)).includes('More')).toBe(isOffered)
    })
  }

  test('the folded line counts what is still open', async ($, on) => {
    const { reply } = engine(on)
    await reply($, THREE)
    await pressAbove(await band($), 'Dismiss')
    const ui = await band($)
    await ui.press({ key: 'fold' })
    expect(await words(ui)).toEqual(['Needs you', '2 things'])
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
    expect(lasts.length).toBeGreaterThan(3)
    expect(new Set(lasts)).toEqual(new Set(['transcript']))
  })
})

describe('the closing line', () => {
  test('is asked for in the system prompt', async ($, on) => {
    engine(on)
    on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'Hello.', scope: 'shared' }] }))
    const { sections } = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: ['desktop'], tools: [], outputStyle: null, traits: [] } as any)
    expect(sections.map((s: any) => s.id)).toEqual(['intro', 'needs-you:closer'])
    expect(sections[1]?.text).toContain('\nOver to you?\n')
    expect(sections[1]?.text).toContain('repeat it and its choices word for word')
    expect(sections[1]?.text).toContain('put steps to follow under a line that says what to do')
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

describe('a prompt that does not go in', () => {
  /** An engine that refuses every prompt. */
  function refusing(on: any) {
    const toasts: string[] = []
    const last = { text: '' }
    on('turn.complete', () => ({ text: last.text }))
    on('prompt.submit', () => ({ drop: 'no' }))
    on('ui.toast', (_$: unknown, e: any) => {
      toasts.push(e.text)
      return { value: undefined }
    })
    return {
      toasts,
      reply: async ($: any, text: string) => {
        last.text = text
        await $.turn.complete({ answer: text, durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer' })
      },
    }
  }

  test('leaves the picks waiting and says so', async ($, on) => {
    const { reply, toasts } = refusing(on)
    await reply($, THREE)
    const ui = await message($, THREE)
    await ui.press({ key: 'choice-0-1' })
    await ui.press({ key: 'send' })
    expect((await ui.find({ key: 'choice-0-1' }))?.props.label).toBe('✓ No')
    expect(toasts).toEqual(['That did not reach Claude, so the question is still open.'])
  })

  test('opens an ask again when it was the only question', async ($, on) => {
    const { reply } = refusing(on)
    await reply($, FENCE)
    await reply($, APPLES)
    await (await message($, APPLES)).press({ key: 'choice-0-0' })
    expect(await isOpen($, APPLES)).toBe(true)
    expect(await isOpen($, FENCE)).toBe(true)
  })

  test('leaves Explain to be pressed again', async ($, on) => {
    const { reply } = refusing(on)
    await reply($, APPLES)
    const ui = await message($, APPLES)
    await ui.press({ key: 'explain-0' })
    expect(await ui.find({ key: 'explain-0' }) !== undefined).toBe(true)
  })

  test('keeps the picks a typed message was to carry', async ($, on) => {
    const { reply } = refusing(on)
    await reply($, THREE)
    await (await message($, THREE)).press({ key: 'choice-0-1' })
    await $.prompt.submit({ text: 'and the branch?', wait: false, origin: { kind: 'composer' } })
    expect((await (await message($, THREE)).find({ key: 'choice-0-1' }))?.props.label).toBe('✓ No')
  })

  test('closes nothing when a typed message is refused', async ($, on) => {
    const { reply } = refusing(on)
    await reply($, APPLES)
    await $.prompt.submit({ text: 'braeburn', wait: false, origin: { kind: 'composer' } })
    expect(await isOpen($, APPLES)).toBe(true)
    await (await message($, APPLES)).press({ key: 'dismiss' })
    expect(await labels(await band($))).toEqual([])
  })
})

describe('reopening', () => {
  test('brings back what was already answered, and draws above the prompt', async ($, on) => {
    const { reply, say } = engine(on)
    await reply($, THREE)
    const ui = await message($, THREE)
    await ui.press({ key: 'choice-0-0' })
    await ui.press({ key: 'send' })
    await say($, 'hold on')
    await (await band($)).press({ key: 'reopen' })
    const above = await band($)
    expect(await labels(above)).toEqual(['Back', 'Next', 'Hide', 'main', 'release', 'Something else', 'Explain', 'Dismiss'])
  })

  test('from the box in the transcript does the same', async ($, on) => {
    const { reply, say } = engine(on)
    await reply($, THREE)
    const ui = await message($, THREE)
    await ui.press({ key: 'choice-0-0' })
    await ui.press({ key: 'send' })
    await say($, 'hold on')
    await (await message($, THREE)).press({ key: 'reopen' })
    const above = await band($)
    expect(await labels(above)).toEqual(['Back', 'Next', 'Hide', 'main', 'release', 'Something else', 'Explain', 'Dismiss'])
  })

  test('from the reply turns to what it opened, and unfolds', async ($, on) => {
    const { reply, say } = engine(on)
    await reply($, THREE)
    const ui = await message($, THREE)
    await ui.press({ key: 'choice-0-0' })
    await ui.press({ key: 'send' })
    await say($, 'hold on')
    await (await message($, FENCE)).press({ key: 'reopen' })
    await (await band($)).press({ key: 'fold' })
    await (await message($, THREE, 'desktop')).press({ key: 'reopen' })
    expect((await (await band($)).findAll({ type: 'Text' })).map((one: any) => one.text)).toContain('Which branch does it land on?')
  })

  test('two quick presses open one box', async ($, on) => {
    engine(on)
    const ui = await message($, APPLES)
    await Promise.allSettled([ui.press({ key: 'reopen' }), ui.press({ key: 'reopen' })])
    expect((await (await band($)).findAll({ type: 'Text' })).map((one: any) => one.text)).not.toContain('1 of 2')
  })

  test('keeps an ask that arrives as it is pressed', async ($, on) => {
    const { reply, say } = engine(on)
    const race = { isOn: false }
    on('state.get', async (_$: unknown, e: any, next: any) => {
      if (race.isOn) {
        race.isOn = false
        await reply($, FENCE)
      }
      return next(e)
    })
    await reply($, APPLES)
    await say($, 'catch me up')
    const ui = await band($)
    race.isOn = true
    await ui.press({ key: 'reopen' })
    expect(await isOpen($, FENCE)).toBe(true)
  })
})

describe('replies the box cannot hold', () => {
  test('an ask under more text than one element takes is drawn above the prompt', async ($, on) => {
    const { reply } = engine(on)
    await reply($, `${'x'.repeat(10001)}\n\n${APPLES}`)
    expect(await labels(await band($))).toContain('Braeburn')
  })

  test('a marker with nothing under it does not end the offer to reopen', async ($, on) => {
    const { reply, say } = engine(on)
    await reply($, APPLES)
    await say($, 'catch me up')
    await reply($, '**Needs you**')
    expect(await labels(await band($))).toEqual(['Reopen', 'OK'])
  })

  for (const [what, text] of [
    ['a marker with nothing under it', '**Needs you**'],
    ['a section longer than one element takes', `**Needs you**\n- ${'x'.repeat(10001)}`],
  ] as const) {
    test(`${what} opens nothing`, async ($, on) => {
      const { reply } = engine(on)
      await reply($, text)
      await reply($, 'Noted.')
      expect(await labels(await band($))).toEqual([])
    })
  }

  test('bullets in a code block at the margin stay in their item', async ($, on) => {
    const { reply } = engine(on)
    const text = '**Needs you**\n- Add this to compose.yaml:\n\n```yaml\n- one\n- two\n```\n- Restart it.'
    await reply($, text)
    const ui = await message($, text)
    expect((await labels(ui)).filter((label: string) => label === 'Done')).toHaveLength(2)
    expect((await ui.findAll({ type: 'Markdown' })).map((m: any) => m.text)).toEqual(['- Add this to compose.yaml:\n\n```yaml\n- one\n- two\n```', '- Restart it.'])
  })
})

describe('while an answer waits to go in', () => {
  /** An engine that holds every prompt until the test lets it in or refuses it. */
  function holding(on: any) {
    const last = { text: '' }
    const held: Array<{ text: string; let: (result?: object) => void; fail: () => void }> = []
    on('session.start', (_$: unknown, e: any) => ({ cwd: e.cwd }))
    on('turn.complete', () => ({ text: last.text }))
    on('ui.toast', () => ({ value: undefined }))
    on('prompt.submit', (_$: unknown, e: any) =>
      new Promise((resolve, reject) => {
        held.push({ text: e.text, let: result => resolve(result ?? e), fail: () => reject(new Error('gone')) })
      }),
    )
    return {
      held,
      waiting: async (count: number) => {
        for (let i = 0; i < 200 && held.length < count; i++) await new Promise(resolve => (globalThis as any).setTimeout(resolve, 1))
        expect(held).toHaveLength(count)
      },
      reply: async ($: any, text: string) => {
        last.text = text
        await $.turn.complete({ answer: text, durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer' })
      },
    }
  }
  const NO = { drop: 'no' }

  test('the question shows as answered, and two refusals put both back with their picks', async ($, on) => {
    const { held, waiting, reply } = holding(on)
    await reply($, THREE)
    const ui = await message($, THREE)
    await ui.press({ key: 'choice-0-1' })
    const first = ui.press({ key: 'send' })
    await waiting(1)
    expect(await ui.find({ type: 'Text', text: '✓ Ship the mod?' }) !== undefined).toBe(true)
    const second = ui.press({ key: 'choice-1-1' })
    await waiting(2)
    expect(await ui.find({ type: 'Text', text: '✓ Ship the mod?' }) !== undefined).toBe(true)
    held[0]?.let(NO)
    await first
    held[1]?.let(NO)
    await second
    expect((await ui.find({ key: 'choice-0-1' }))?.props.label).toBe('✓ No')
    expect((await ui.find({ key: 'choice-1-1' }))?.props.label).toBe('✓ release')
  })

  test('a refusal leaves alone an answer that went in after it', async ($, on) => {
    const { held, waiting, reply } = holding(on)
    await reply($, THREE)
    const ui = await message($, THREE)
    await ui.press({ key: 'choice-0-1' })
    const first = ui.press({ key: 'send' })
    await waiting(1)
    const second = ui.press({ key: 'choice-1-1' })
    await waiting(2)
    held[1]?.let()
    await second
    held[0]?.let(NO)
    await first
    expect(await ui.find({ key: 'choice-0-1' }) !== undefined).toBe(true)
    expect(await ui.find({ key: 'choice-1-1' })).toBe(undefined)
  })

  test('a refusal does not bring back a box dismissed meanwhile', async ($, on) => {
    const { held, waiting, reply } = holding(on)
    await reply($, THREE)
    const ui = await message($, THREE)
    await ui.press({ key: 'choice-0-1' })
    const sent = ui.press({ key: 'send' })
    await waiting(1)
    await ui.press({ key: 'dismiss' })
    held[0]?.let(NO)
    await sent
    expect(await isOpen($, THREE)).toBe(false)
  })

  test('a refusal keeps a pick made meanwhile', async ($, on) => {
    const { held, waiting, reply } = holding(on)
    const four = `${THREE}\n- And the fence?\n  1. Green\n  2. Black`
    await reply($, four)
    const ui = await message($, four)
    await ui.press({ key: 'choice-0-1' })
    const sent = ui.press({ key: 'send' })
    await waiting(1)
    await ui.press({ key: 'choice-3-1' })
    held[0]?.let(NO)
    await sent
    expect((await ui.find({ key: 'choice-3-1' }))?.props.label).toBe('✓ Black')
    expect((await ui.find({ key: 'choice-0-1' }))?.props.label).toBe('✓ No')
  })

  test('Explain refused after the question was answered does not open it again', async ($, on) => {
    const { held, waiting, reply } = holding(on)
    await reply($, THREE)
    const ui = await message($, THREE)
    const asked = ui.press({ key: 'explain-0' })
    await waiting(1)
    await ui.press({ key: 'choice-0-1' })
    const sent = ui.press({ key: 'send' })
    await waiting(2)
    held[1]?.let()
    await sent
    held[0]?.let(NO)
    await asked
    expect(await ui.find({ key: 'choice-0-1' })).toBe(undefined)
  })

  test('Explain does not go out with an answer to the same question', async ($, on) => {
    const { reply, submitted } = engine(on)
    const text = `${APPLES}\n- Water the plants.`
    await reply($, text)
    const ui = await message($, text)
    await Promise.allSettled([ui.press({ key: 'choice-0-0' }), ui.press({ key: 'explain-0' })])
    expect(submitted).toEqual(['Which apples should I buy?\nBraeburn'])
  })

  for (const isFolded of [false, true]) test(`nothing is drawn above the prompt for a box whose last answer is on its way${isFolded ? ', folded' : ''}`, async ($, on) => {
    const { held, waiting, reply } = holding(on)
    await reply($, APPLES)
    await reply($, 'CI is green.')
    const ui = await band($)
    if (isFolded) await ui.press({ key: 'fold' })
    const sent = isFolded ? (await message($, APPLES)).press({ key: 'choice-0-1' }) : pressAbove(ui, 'Russet')
    await waiting(1)
    expect((await ui.findAll({ type: 'Text' })).map((text: any) => text.text)).not.toContain('Needs you')
    held[0]?.let()
    await sent
  })

  test('what a message closed can be reopened while another answer is on its way', async ($, on) => {
    const { held, waiting, reply } = holding(on)
    await reply($, APPLES)
    await reply($, FENCE)
    const sent = (await message($, APPLES)).press({ key: 'choice-0-1' })
    await waiting(1)
    const typed = $.prompt.submit({ text: 'green', wait: false, origin: { kind: 'composer' } })
    await waiting(2)
    held[1]?.let()
    await typed
    expect(await labels(await band($))).toEqual(['Reopen', 'OK'])
    held[0]?.let()
    await sent
  })

  test('an answer that arrives settles its question in a box closed meanwhile', async ($, on) => {
    const { held, waiting, reply } = holding(on)
    await reply($, THREE)
    const ui = await message($, THREE)
    await ui.press({ key: 'choice-0-1' })
    const sent = ui.press({ key: 'send' })
    await waiting(1)
    const typed = $.prompt.submit({ text: 'hold on', wait: false, origin: { kind: 'composer' } })
    await waiting(2)
    held[1]?.let()
    await typed
    held[0]?.let()
    await sent
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    await (await message($, THREE)).press({ key: 'reopen' })
    const after = await message($, THREE)
    expect(await after.find({ key: 'choice-0-1' })).toBe(undefined)
    expect(await after.find({ key: 'choice-1-1' }) !== undefined).toBe(true)
  })

  test('a question asked again while its answer waits is done in the new box when the answer goes in', async ($, on) => {
    const { held, waiting, reply } = holding(on)
    const header = '**Needs you**\n- Which colour?\n  1. Red (recommended)\n  2. Blue\n- Which size?\n  1. Big (recommended)\n  2. Small'
    const again = '**Needs you**\n- Still open: which colour?\n  1. Red (recommended)\n  2. Blue\n- Still open: which size?\n  1. Big (recommended)\n  2. Small'
    await reply($, header)
    const ui = await message($, header)
    await ui.press({ key: 'choice-1-1' })
    const sent = ui.press({ key: 'send' })
    await waiting(1)
    await reply($, again)
    // Until then it cannot be answered a second time.
    expect(await (await message($, again)).find({ key: 'choice-1-0' })).toBe(undefined)
    held[0]?.let()
    await sent
    const after = await message($, again)
    expect(await after.find({ key: 'choice-0-0' }) !== undefined).toBe(true)
    expect(await after.find({ key: 'choice-1-0' })).toBe(undefined)
    expect(await after.find({ key: 'accept' })).toBe(undefined)
  })

  test('a question asked again while its answer waits opens in the new box alone if the answer is refused', async ($, on) => {
    const { held, waiting, reply } = holding(on)
    await reply($, `${APPLES}\n- Water the plants.`)
    const earlier = `${APPLES}\n- Water the plants.`
    const sent = (await message($, earlier)).press({ key: 'choice-0-1' })
    await waiting(1)
    await reply($, APPLES)
    held[0]?.let(NO)
    await sent
    expect(await (await message($, earlier)).find({ key: 'choice-0-1' })).toBe(undefined)
    expect((await (await message($, APPLES)).find({ key: 'choice-0-1' }))?.props.label).toBe('✓ Russet')
  })

  test('a box with nothing left but an answer on its way offers no Reopen, and none is counted as closed', async ($, on) => {
    const { held, waiting, reply } = holding(on)
    await reply($, APPLES)
    const typed = $.prompt.submit({ text: 'the red ones', wait: false, origin: { kind: 'composer' } })
    await waiting(1)
    const ui = await message($, APPLES)
    const sent = ui.press({ key: 'choice-0-1' })
    await waiting(2)
    expect(await labels(ui)).toEqual([])
    // The reply shows what was asked again, not a line that says nothing is left of it.
    expect(await (await message($, APPLES, 'desktop')).find({ type: 'Markdown' }) !== undefined).toBe(true)
    held[0]?.let()
    await typed
    expect(await labels(await band($))).toEqual([])
    held[1]?.let()
    await sent
  })

  test('an answer on its way as the session starts is open again in a closed ask too', async ($, on) => {
    const { held, waiting, reply } = holding(on)
    await reply($, THREE)
    const ui = await message($, THREE)
    await ui.press({ key: 'choice-0-1' })
    const sent = ui.press({ key: 'send' })
    await waiting(1)
    const typed = $.prompt.submit({ text: 'hold on', wait: false, origin: { kind: 'composer' } })
    await waiting(2)
    held[1]?.let()
    await typed
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    await (await message($, THREE)).press({ key: 'reopen' })
    expect((await (await message($, THREE)).find({ key: 'choice-0-1' }))?.props.label).toBe('✓ No')
    held[0]?.let()
    await sent
  })

  test('a submit that throws counts as refused', async ($, on) => {
    const { held, waiting, reply } = holding(on)
    await reply($, APPLES)
    const ui = await message($, APPLES)
    const sent = ui.press({ key: 'choice-0-1' })
    await waiting(1)
    held[0]?.fail()
    await sent
    expect((await ui.find({ key: 'choice-0-1' }))?.props.label).toBe('✓ Russet')
  })

  test('a typed message that throws leaves its picks waiting', async ($, on) => {
    const { held, waiting, reply } = holding(on)
    await reply($, THREE)
    await (await message($, THREE)).press({ key: 'choice-0-1' })
    const typed = $.prompt.submit({ text: 'and the branch?', wait: false, origin: { kind: 'composer' } }).then(() => 'sent', () => 'failed')
    await waiting(1)
    held[0]?.fail()
    expect(await typed).toBe('failed')
    expect((await (await message($, THREE)).find({ key: 'choice-0-1' }))?.props.label).toBe('✓ No')
  })

  test('a typed message closes only the asks that were open when it was typed', async ($, on) => {
    const { held, waiting, reply } = holding(on)
    await reply($, APPLES)
    const typed = $.prompt.submit({ text: 'braeburn', wait: false, origin: { kind: 'composer' } })
    await waiting(1)
    await reply($, FENCE)
    held[0]?.let()
    await typed
    expect(await isOpen($, APPLES)).toBe(false)
    expect(await isOpen($, FENCE)).toBe(true)
  })

  test('an answer still waiting when the session ended is asked for again, with its pick', async ($, on) => {
    const { held, waiting, reply } = holding(on)
    await reply($, APPLES)
    const ui = await message($, APPLES)
    const sent = ui.press({ key: 'choice-0-1' })
    await waiting(1)
    expect(await isOpen($, APPLES)).toBe(false)
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    expect((await (await message($, APPLES)).find({ key: 'choice-0-1' }))?.props.label).toBe('✓ Russet')
    held[0]?.let()
    await sent
  })
})

test('OK ends the offer to reopen', async ($, on) => {
  const { reply, say } = engine(on)
  await reply($, APPLES)
  await say($, 'braeburn')
  await (await band($)).press({ key: 'forget' })
  expect(await labels(await band($))).toEqual([])
  expect(await isOpen($, APPLES)).toBe(false)
})

describe("the sidebar's waiting mark", () => {
  /** The desktop app beneath the plugin: it refuses while `app.isWorking`, and keeps the order of things. */
  function desktop(on: any) {
    const app = { isWorking: false, isSilent: false }
    const log: string[] = []
    /** How many prompts had gone when each call came. */
    const sentBefore: number[] = []
    const kit = engine(on)
    const clock = mock.clock(on)
    on('mcp.call', async (_$: unknown, e: any) => {
      if (app.isSilent) await clock.sleep(60_000)
      sentBefore.push(kit.submitted.length)
      log.push(`${e.server} ${e.tool} ${JSON.stringify(e.args)}${app.isWorking ? ' refused' : ''}`)
      return { value: { content: [], isError: app.isWorking } }
    })
    return { ...kit, app, clock, log, sentBefore }
  }
  const MARK = 'ccd_sidebar mark_completed {"session_id":"self"}'

  test('goes as an answer is pressed, before it is sent', async ($, on) => {
    const { reply, log, sentBefore, submitted } = desktop(on)
    await reply($, APPLES)
    await (await message($, APPLES)).press({ key: 'choice-0-1' })
    expect(log).toEqual([MARK])
    expect(sentBefore).toEqual([0])
    expect(submitted).toHaveLength(1)
  })

  test('stays while anything is still open: after Explain, and after part of a box', async ($, on) => {
    const { reply, log, say } = desktop(on)
    await reply($, THREE)
    const ui = await message($, THREE)
    await ui.press({ key: 'explain-0' })
    await ui.press({ key: 'choice-0-0' })
    await ui.press({ key: 'send' })
    expect(log).toEqual([])
    await ui.press({ key: 'choice-1-0' })
    expect(log).toEqual([])
    await ui.press({ key: 'done-2' })
    expect(log).toEqual([MARK])
    await reply($, APPLES)
    // The app takes it off by itself for a typed message.
    await say($, 'the red ones')
    expect(log).toEqual([MARK])
  })

  test('an app that never answers holds the answer up for a second at most', async ($, on) => {
    const { reply, app, clock, submitted } = desktop(on)
    await reply($, APPLES)
    app.isSilent = true
    const sent = (await message($, APPLES)).press({ key: 'choice-0-1' })
    await clock.advance(999)
    expect(submitted).toEqual([])
    await clock.advance(1)
    await sent
    expect(submitted).toHaveLength(1)
  })

  test('goes when the last question is dismissed, and not before', async ($, on) => {
    const { reply, log } = desktop(on)
    await reply($, THREE)
    const ui = await band($)
    await pressAbove(ui, 'Dismiss')
    await pressAbove(ui, 'Dismiss')
    expect(log).toEqual([])
    await pressAbove(ui, 'Dismiss')
    expect(log).toEqual([MARK])
    await reply($, APPLES)
    await (await message($, APPLES)).press({ key: 'dismiss' })
    expect(log).toEqual([MARK, MARK])
  })

  /** An answer pressed while Claude works: it waits for that turn to end, and then starts its own. */
  async function pressedMidTurn($: any, on: any) {
    const kit = desktop(on)
    await kit.reply($, APPLES)
    kit.app.isWorking = true
    await (await message($, APPLES)).press({ key: 'choice-0-1' })
    kit.app.isWorking = false
    return kit
  }

  test('refused while the session works, it goes once the turn the answer starts has ended', async ($, on) => {
    const { reply, log, clock } = await pressedMidTurn($, on)
    await reply($, 'Bought.')
    await clock.advance(1499)
    expect(log).toEqual([`${MARK} refused`])
    await clock.advance(1)
    expect(log).toEqual([`${MARK} refused`, MARK])
    await reply($, 'Anything else can wait.')
    await clock.advance(1500)
    expect(log).toHaveLength(2)
  })

  test('dismissed while the session works, it goes once that turn has ended', async ($, on) => {
    const { reply, log, app, clock } = desktop(on)
    await reply($, APPLES)
    app.isWorking = true
    await (await message($, APPLES)).press({ key: 'dismiss' })
    app.isWorking = false
    await reply($, 'Done.')
    await clock.advance(1500)
    expect(log).toEqual([`${MARK} refused`, MARK])
  })

  for (const [what, text, reason] of [
    ['has asked something new', FENCE, 'answer'],
    ['ends on a question of its own', 'All green.\n\nShall I merge it?', 'answer'],
    ['has a question on the line before its last', 'Shall I merge it?\nIt is green.', 'answer'],
    ['failed', '', 'error'],
    ['was stopped', 'Half of', 'aborted'],
  ] as const) {
    test(`stays when that turn ${what}`, async ($, on) => {
      const { log, clock, last } = await pressedMidTurn($, on)
      last.text = text
      await $.turn.complete({ answer: text, durationMs: 1, isAborted: false, turnId: 't2', reason } as any)
      await clock.advance(1500)
      expect(log).toEqual([`${MARK} refused`])
    })
  }

  test('a question earlier in the reply does not hold it', async ($, on) => {
    const { reply, log, clock } = await pressedMidTurn($, on)
    await reply($, 'Was it the cache? It was.\n\nFixed.\n\nMerged.')
    await clock.advance(1500)
    expect(log).toHaveLength(2)
  })

  test('an answer that was refused owes nothing', async ($, on) => {
    const log: string[] = []
    const clock = mock.clock(on)
    const last = { text: APPLES }
    on('turn.complete', () => ({ text: last.text }))
    on('prompt.submit', () => ({ drop: 'no' }))
    on('ui.toast', () => ({ value: undefined }))
    on('mcp.call', () => {
      log.push('refused')
      return { value: { content: [], isError: true } }
    })
    const end = () => $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
    await end()
    const ui = await message($, APPLES)
    await ui.press({ key: 'choice-0-1' })
    await $.prompt.submit({ text: 'x', wait: false, origin: { kind: 'task-notification' } })
    last.text = 'Noted.'
    await end()
    await clock.advance(1500)
    expect(log).toEqual(['refused'])
  })

  test('is not looked for again after it has gone', async ($, on) => {
    const { reply, log, clock } = desktop(on)
    await reply($, APPLES)
    await (await message($, APPLES)).press({ key: 'choice-0-1' })
    await reply($, 'Bought.')
    await clock.advance(1500)
    expect(log).toEqual([MARK])
  })
})
