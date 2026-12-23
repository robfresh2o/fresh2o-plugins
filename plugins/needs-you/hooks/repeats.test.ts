import { describe, expect, mock, test } from 'claude-code/testing'
import { repeatsIn } from './repeats'

/** One question asked four times over a minute of background work, as real replies worded it. */
const RESTART = [
  "- This is a good time to restart the Claude app. The two changes everything else waits on are both on their full test runs, which carry on through a restart. Five sessions still have work going on this Mac, so they need a few minutes to save and stop first. Do you want to restart tonight?\n  1. Yes, get them to a safe stopping point and tell me when to restart (recommended)\n  2. Not tonight, carry on",
  "- It's still a good time to restart the Claude app, and the other session agrees. Its side is already getting ready, and my two sessions can stop within a few minutes of your answer. Do you want to restart tonight?\n  1. Yes, get them all stopped and tell me when to restart (recommended)\n  2. Not tonight, carry on",
  "- The other session is stopping its work now, so a restart is only a few minutes away if you'd like one. Do you want to restart the Claude app tonight?\n  1. Yes, get the rest stopped and tell me when to restart (recommended)\n  2. Not tonight, carry on",
  "- Still open from before: do you want to restart the Claude app tonight? The two full test runs carry on through a restart, and local testing is paused for the next half hour anyway, so it's a good time.\n  1. Yes, get the rest stopped and tell me when to restart (recommended)\n  2. Not tonight, carry on",
].map(item => `**Needs you**\n\n${item}`)

const MAILING = [
  '**Needs you**',
  '',
  "- **Check three things in the mailing list.** The privacy policy makes promises that depend on them, and I can't see your account.",
  '  1. Click your name at the top right, then **Settings > Email**. Open and click tracking should be off.',
  '  2. Open the "Newsletter" form, then **Settings > Incentive**.',
  "  3. Look down your subscribers for any address you don't recognise.",
  '',
  '- **Choose the words people see after signing up.** The page says "You\'re on the list. Check your email and confirm your address to keep your place." The privacy policy says you only join once you confirm, so the two don\'t match. Which should it say?',
  '  1. "Nearly there. Check your email and confirm your address to join the list." (recommended)',
  '  2. Keep it as it is, and I\'ll change the policy to match',
].join('\n')

const CHECK = [
  '**Needs you**',
  '',
  '- **Check 1: do people have to confirm their address?**',
  '  1. Go to [the forms page](https://example.com/forms) and open "Newsletter".',
  '  2. Click **Settings** in the bar across the top, then the **Confirmation Email** tab.',
  '  3. "Send confirmation email" should be **ticked**.',
  '  4. "Auto-confirm new subscribers" should be **unticked**.',
  '  5. "After confirming redirect to" should be `https://example.com/joined/`.',
].join('\n')

const TWO = '**Needs you**\n- Which apples should I buy?\n  1. Braeburn (recommended)\n  2. Russet\n- Water the plants.'
const APPLES_AGAIN = '**Needs you**\n- The shop shuts at six. Is it Braeburn or Russet?\n  1. Braeburn (recommended)\n  2. Russet'

/** The first of the earlier ones is put again by the first of the new. */
const SAME = '{"why": "Both ask it.", "repeats": [{"earlier": 1, "new": 1}]}'
const NONE = '{"why": "", "repeats": []}'

function engine(on: any) {
  const last = { text: '' }
  const submitted: string[] = []
  const asked: any[] = []
  /** What the model says next, or a refusal to be asked at all. */
  const judge: { says: string; once?: string; isBlocked?: boolean; fails?: boolean; before?: () => Promise<unknown> } = { says: NONE }
  const clock = mock.clock(on)
  on('turn.complete', () => ({ text: last.text }))
  /** Holds a prompt back, as a turn under way does. */
  const hold: { until?: Promise<void> } = {}
  on('prompt.submit', async (_$: unknown, e: any) => {
    await hold.until
    submitted.push(e.text)
    return e
  })
  on('model.complete', async (_$: unknown, e: any) => {
    asked.push(e)
    await judge.before?.()
    const says = judge.once ?? judge.says
    judge.once = undefined
    if (judge.isBlocked) throw new Error('blocked')
    const usage = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
    return { value: judge.fails ? { isAnswered: false, reason: 'aborted', usage } : { isAnswered: true, text: says, usage } }
  })
  on('ui.render', ($: any, e: any) => $.ui.resolve(e).Text({ children: 'engine' }))
  return {
    last,
    hold,
    judge,
    asked,
    submitted,
    reply: async ($: any, text: string) => {
      last.text = text
      await $.turn.complete({ answer: text, durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer' })
      await clock.advance(1)
      await clock.settle?.()
    },
  }
}

const band = ($: any, bodyColumns = 120) =>
  $.ui.mount({
    plugin: 'needs-you',
    surface: 'desktop',
    component: 'AbovePrompt',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 20, bodyColumns, scroll: { offset: 0, bodyRows: 20 }, view: {} },
  })
const labels = async (ui: any) => (await ui.findAll({ type: 'Button' })).map((b: any) => b.props.label)
/** The plain text drawn, less the row the engine draws beneath. */
const words = async (ui: any) => (await ui.findAll({ type: 'Text' })).map((one: any) => one.text).filter((text: string) => text !== 'engine')
const press = async (ui: any, label: string) => ui.press({ key: (await ui.findAll({ type: 'Button' })).find((b: any) => b.props.label === label)?.props.key })

describe('a question asked again in other words', () => {
  test('four askings of one question leave one, and one answer goes', async ($, on) => {
    const { reply, judge, submitted } = engine(on)
    judge.says = SAME
    for (const text of RESTART) await reply($, text)
    const ui = await band($)
    expect(await words(ui)).not.toContain('1 of 4')
    expect(await labels(ui)).toContain('Show the 3 earlier ones this replaced')
    await ui.press({ key: (await ui.findAll({ type: 'Button' })).find((b: any) => b.props.label === '2')?.props.key })
    expect(submitted).toHaveLength(1)
    expect(submitted[0]).toMatch(/^Still open from before: .*\nNot tonight, carry on$/)
    expect(await labels(await band($))).toEqual([])
  })

  test('the ones it replaced come back when asked for', async ($, on) => {
    const { reply, judge } = engine(on)
    judge.says = SAME
    for (const text of RESTART) await reply($, text)
    const ui = await band($)
    await press(ui, 'Show the 3 earlier ones this replaced')
    const open = await band($)
    expect((await words(open)).some((text: string) => / of 4$/.test(text))).toBe(true)
    expect((await labels(open)).some((label: string) => label.startsWith('Show the'))).toBe(false)
  })

  test('only the item asked again goes, and comes back to its own box', async ($, on) => {
    const { reply, judge } = engine(on)
    await reply($, TWO)
    judge.says = SAME
    await reply($, APPLES_AGAIN)
    expect(await words(await band($))).toContain('1 of 2')
    const ui = await band($)
    if (!(await labels(ui)).includes('Show the earlier one this replaced')) await press(ui, 'Next')
    await press(ui, 'Show the earlier one this replaced')
    expect((await words(await band($))).some((text: string) => / of 3$/.test(text))).toBe(true)
  })

  test('what a question replaced goes on to the one that repeats it word for word', async ($, on) => {
    const { reply, judge } = engine(on)
    judge.says = SAME
    await reply($, RESTART[0]!)
    await reply($, RESTART[1]!)
    await reply($, `Morning.\n\n${RESTART[1]}`)
    expect(await labels(await band($))).toContain('Show the earlier one this replaced')
  })

  test('the model is asked only when something earlier is open, and is given both', async ($, on) => {
    const { reply, asked } = engine(on)
    await reply($, RESTART[0]!)
    await reply($, RESTART[0]!)
    expect(asked).toHaveLength(0)
    await reply($, RESTART[1]!)
    expect(asked).toHaveLength(1)
    expect(asked[0].model).toBe('sonnet')
    expect(asked[0].timeoutMs).toBe(20000)
    expect(asked[0].system).toContain('A request wrongly taken off the screen is lost')
    expect(asked[0].schema.required).toEqual(['why', 'repeats'])
    expect(asked[0].prompt).toContain('<request number="1">\n- This is a good time')
    expect(asked[0].prompt).toContain("<new>\n<request number=\"1\">\n- It's still a good time")
  })

  test('a line that leads in to the questions goes to the model with them', async ($, on) => {
    const { reply, asked } = engine(on)
    await reply($, '**Needs you**\nPR 7 is ready.\n- Merge it?\n  1. Yes (recommended)\n  2. No')
    await reply($, '**Needs you**\nPR 8 is ready.\n- Merge that?\n  1. Yes (recommended)\n  2. No')
    expect(asked[0].prompt).toContain('PR 7 is ready.\n- Merge it?')
    expect(asked[0].prompt).toContain('PR 8 is ready.\n- Merge that?')
  })

  for (const [what, set] of [
    ['finds no repeat', {}],
    ['answers something else', { says: 'They look alike to me.' }],
    ['names one that is not there', { says: '{"repeats": [{"earlier": 1, "new": 1}, {"earlier": 9, "new": 1}]}' }],
    ['names a new one that is not there', { says: '{"repeats": [{"earlier": 1, "new": 2}]}' }],
    ['does not answer', { fails: true }],
    ['is not allowed', { isBlocked: true }],
  ] as const) {
    test(`every question stays when the model ${what}`, async ($, on) => {
      const { reply, judge } = engine(on)
      Object.assign(judge, set)
      await reply($, RESTART[0]!)
      await reply($, RESTART[1]!)
      expect(await words(await band($))).toContain('1 of 2')
    })
  }

  test('a question with a pick on it stays, and the model is not asked about it', async ($, on) => {
    const { reply, judge, asked } = engine(on)
    await reply($, `${TWO}\n- Which pears?\n  1. Comice\n  2. Conference`)
    await press(await band($), 'Russet')
    judge.says = SAME
    await reply($, '**Needs you**\n- Something else entirely.')
    expect(asked[0].prompt).not.toContain('Which apples')
  })

  test('a question answered while the model was asked is not answered twice', async ($, on) => {
    const { reply, judge, submitted } = engine(on)
    await reply($, RESTART[0]!)
    judge.says = SAME
    judge.before = async () => {
      judge.before = undefined
      await $.prompt.submit({ text: 'Not tonight', wait: false, origin: { kind: 'composer' } })
    }
    await reply($, RESTART[1]!)
    expect(submitted).toEqual(['Not tonight'])
    // The message closed both, so there is only the offer to open them again.
    expect(await labels(await band($))).toEqual(['Reopen', 'OK'])
  })

  test('an answer from the model is read strictly', () => {
    expect(repeatsIn('{"why": "Same {thing}.", "repeats": [{"earlier": 2, "new": 1}, {"earlier": 2, "new": 2}, {"earlier": 1, "new": 2}]}', 2, 2)).toEqual([{ earlier: 1, fresh: 0 }, { earlier: 0, fresh: 1 }])
    expect(repeatsIn(`\`\`\`json\n${SAME}\n\`\`\``, 1, 1)).toEqual([{ earlier: 0, fresh: 0 }])
    for (const text of ['', '{"repeats": "1"}', '{"repeats": [1]}', '{"repeats": [null]}', '{"repeats": [{"earlier": 0, "new": 1}]}', '{"repeats": [{"earlier": 1.5, "new": 1}]}', '{"repeats": [{"earlier": 3, "new": 1}]}', '{"repeats": [{"earlier": 1}]}', '{"repeats": [{"earlier": 1, "new": 1}'])
      expect(repeatsIn(text, 2, 2)).toEqual([])
  })
})

/** Two questions in one reply, of which the first asks RESTART again. */
const EVENING = '**Needs you**\n- Restart the app this evening?\n  1. Yes (recommended)\n  2. No\n- Which pears?\n  1. Comice (recommended)\n  2. Conference'
const TONIGHT = '**Needs you**\n- Do you want to restart the app tonight?\n  1. Yes (recommended)\n  2. No'
const FIGS = '**Needs you**\n- Which figs?\n  1. Black (recommended)\n  2. Green'

describe('what a question replaced', () => {
  const BACK = 'Show the earlier one this replaced'

  test('shows on that question alone, and is settled with it', async ($, on) => {
    const { reply, judge, submitted } = engine(on)
    await reply($, TONIGHT)
    judge.says = SAME
    await reply($, EVENING)
    const ui = await band($)
    expect(await words(ui)).toContain('Restart the app this evening?')
    expect(await labels(ui)).toContain(BACK)
    await press(ui, 'Next')
    expect(await words(ui)).toContain('Which pears?')
    expect(await labels(ui)).not.toContain(BACK)
    await press(ui, 'Back')
    await press(ui, 'No')
    await press(ui, 'Send 1 of 2')
    expect(submitted[0]).toContain('Restart the app this evening?\nNo')
    const left = await band($)
    expect(await words(left)).toContain('Which pears?')
    expect(await labels(left)).not.toContain(BACK)
  })

  test('is found by its old words when he answers it as it is asked again', async ($, on) => {
    const { reply, judge } = engine(on)
    await reply($, FIGS)
    await reply($, TONIGHT)
    judge.says = '{"repeats": [{"earlier": 2, "new": 1}]}'
    await reply($, '**Needs you**\n- Restart the app this evening?\n  1. Yes\n  2. No')
    await $.prompt.submit({ text: 'Do you want to restart the app tonight?\nafter ten', wait: false, origin: { kind: 'composer' } })
    const ui = await band($)
    expect(await words(ui)).toContain('Which figs?')
    expect(await labels(ui)).not.toContain('Reopen')
    expect(await labels(ui)).not.toContain('Next')
  })

  for (const second of ['- The docs change is green. Merge it?', 'The docs change is green.\n- Merge it?']) {
    test(`does not go with another question that holds its old words: ${second}`, async ($, on) => {
      const { reply, judge } = engine(on)
      const yesNo = '\n  1. Yes (recommended)\n  2. No'
      await reply($, `**Needs you**\nThe login fix is ready.\n- Merge it?${yesNo}`)
      judge.says = SAME
      await reply($, `**Needs you**\n- Merge the login fix into main?${yesNo}`)
      judge.says = NONE
      await reply($, `**Needs you**\n${second}${yesNo}`)
      expect(await words(await band($))).toContain('1 of 2')
      await $.prompt.submit({ text: `${second.split('- ')[1]}\nNot until Monday`, wait: false, origin: { kind: 'composer' } })
      const ui = await band($)
      expect(await words(ui)).toContain('Merge the login fix into main?')
      expect(await labels(ui)).not.toContain('Next')
    })
  }

  test('follows its question to another place, in other words and then word for word', async ($, on) => {
    const { reply, judge } = engine(on)
    await reply($, TONIGHT)
    judge.says = SAME
    await reply($, EVENING)
    // The pears stand first from here, so the restart is the second question of each.
    const pears = '- Which pears?\n  1. Comice (recommended)\n  2. Conference'
    judge.says = '{"why": "", "repeats": [{"earlier": 1, "new": 2}]}'
    await reply($, `**Needs you**\n${pears}\n- Restart it before bed?\n  1. Yes\n  2. No`)
    const shows = async () => {
      const ui = await band($)
      const seen: Record<string, string | undefined> = {}
      for (let i = 0; i < 2; i++) {
        seen[(await words(ui)).find((text: string) => text.endsWith('?')) ?? ''] = (await labels(ui)).find((label: string) => label.startsWith('Show the'))
        await press(ui, 'Next')
      }
      return seen
    }
    const both = { 'Which pears?': undefined, 'Restart it before bed?': 'Show the 2 earlier ones this replaced' }
    expect(await shows()).toEqual(both)
    judge.says = NONE
    await reply($, `**Needs you**\n- Restart it before bed?\n  1. Yes\n  2. No\n${pears}`)
    expect(await shows()).toEqual(both)
  })

  test('does not come back once the same words have been answered elsewhere', async ($, on) => {
    const { reply, judge } = engine(on)
    await reply($, TONIGHT)
    judge.says = SAME
    await reply($, EVENING)
    judge.says = NONE
    await reply($, TONIGHT)
    const ui = await band($)
    while (!(await words(ui)).includes('Do you want to restart the app tonight?')) await press(ui, 'Next')
    await press(ui, 'No')
    await press(ui, 'Send 1 of 3')
    const left = await band($)
    for (let i = 0; i < 2; i++) {
      expect(await labels(left)).not.toContain(BACK)
      await press(left, 'Next')
    }
  })

  test('comes back without what had been answered beside it', async ($, on) => {
    const { reply, judge } = engine(on)
    await reply($, EVENING)
    const ui = await band($)
    await press(ui, 'Next')
    await press(ui, 'Comice')
    await press(ui, 'Send 1 of 2')
    judge.says = SAME
    await reply($, TONIGHT)
    await press(await band($), BACK)
    const back = await band($)
    expect((await words(back)).some((text: string) => / of 2$/.test(text))).toBe(true)
    expect(await words(back)).not.toContain('Which pears?')
    await press(back, 'Next')
    expect(await words(back)).not.toContain('Which pears?')
  })

  test('comes back one question at a time, with nothing listed twice', async ($, on) => {
    const { reply, judge } = engine(on)
    await reply($, TONIGHT)
    await reply($, FIGS)
    judge.says = '{"repeats": [{"earlier": 1, "new": 1}, {"earlier": 2, "new": 2}]}'
    await reply($, EVENING)
    await press(await band($), BACK)
    const ui = await band($)
    const seen: Record<string, boolean> = {}
    for (let i = 0; i < 3; i++) {
      seen[(await words(ui)).find((text: string) => text.endsWith('?')) ?? ''] = (await labels(ui)).includes(BACK)
      await press(ui, 'Next')
    }
    expect(seen).toEqual({ 'Do you want to restart the app tonight?': false, 'Restart the app this evening?': false, 'Which pears?': true })
  })

  test('is not left on a question that is itself brought back', async ($, on) => {
    const { reply, judge } = engine(on)
    await reply($, TONIGHT)
    judge.says = SAME
    await reply($, EVENING)
    await reply($, '**Needs you**\n- Shall we restart the app before bed?\n  1. Yes\n  2. No')
    const ui = await band($)
    if (!(await labels(ui)).includes('Show the 2 earlier ones this replaced')) await press(ui, 'Next')
    await press(ui, 'Show the 2 earlier ones this replaced')
    const back = await band($)
    expect((await words(back)).some((text: string) => / of 4$/.test(text))).toBe(true)
    for (let i = 0; i < 4; i++) {
      expect(await labels(back)).not.toContain(BACK)
      await press(back, 'Next')
    }
  })

  test('is kept only as far as there is room, so new questions still open', async ($, on) => {
    const { reply, judge } = engine(on)
    judge.says = SAME
    for (let n = 1; n <= 130; n++) await reply($, `**Needs you**\n- ${'The build is slow. '.repeat(50)}Restart it now, for version ${n}?\n  1. Yes\n  2. No`)
    const ui = await band($)
    expect((await words(ui))[1]).toContain('for version 130?')
    expect(await labels(ui)).toContain('Show the 9 earlier ones this replaced')
  })

  test('a reply that goes back to the first wording does not count itself', async ($, on) => {
    const { reply, judge } = engine(on)
    judge.says = SAME
    await reply($, RESTART[0]!)
    await reply($, RESTART[1]!)
    await reply($, RESTART[0]!)
    expect(await labels(await band($))).toContain(BACK)
  })
})

describe('while the model decides', () => {
  /** What he does before the answer lands. */
  const during = async ($: any, on: any, first: string, second: string, act: (kit: ReturnType<typeof engine>) => Promise<unknown>, says = SAME) => {
    const kit = engine(on)
    await kit.reply($, first)
    kit.judge.says = says
    kit.judge.before = async () => {
      kit.judge.before = undefined
      await act(kit)
    }
    await kit.reply($, second)
    return kit
  }

  test('a new question dismissed leaves the earlier one, whatever else its reply asks', async ($, on) => {
    await during($, on, TONIGHT, EVENING, async () => {
      const ui = await band($)
      while (!(await words(ui)).includes('Restart the app this evening?')) await press(ui, 'Next')
      await press(ui, 'Dismiss')
    })
    const ui = await band($)
    const seen = [...(await words(ui))]
    await press(ui, 'Next')
    seen.push(...(await words(ui)))
    expect(seen).toContain('Do you want to restart the app tonight?')
  })

  test('a pick made on the earlier one keeps it', async ($, on) => {
    await during($, on, TONIGHT, EVENING, async () => {
      const ui = await band($)
      while (!(await words(ui)).includes('Do you want to restart the app tonight?')) await press(ui, 'Next')
      await press(ui, 'No')
    })
    expect(await labels(await band($))).toContain('Send 1 of 3')
  })

  test('a newer reply does not stop it, or take its place', async ($, on) => {
    await during($, on, RESTART[0]!, RESTART[1]!, async kit => {
      kit.judge.once = SAME
      kit.judge.says = NONE
      kit.last.text = FIGS
      await $.turn.complete({ answer: FIGS, durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' })
    })
    const ui = await band($)
    expect(await words(ui)).toContain('1 of 2')
    expect(await labels(ui)).toContain('Show the earlier one this replaced')
  })

  test('the turn has ended already', async ($, on) => {
    const kit = engine(on)
    await kit.reply($, RESTART[0]!)
    kit.last.text = RESTART[1]!
    await $.turn.complete({ answer: RESTART[1]!, durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' })
    expect(kit.asked).toHaveLength(0)
  })

  test('a question whose answer is on its way is not offered as one to replace', async ($, on) => {
    const kit = engine(on)
    await kit.reply($, `${TWO}\n- Which pears?\n  1. Comice\n  2. Conference`)
    let letIn = () => {}
    kit.hold.until = new Promise<void>(done => (letIn = done))
    const ui = await band($)
    await press(ui, 'Russet')
    const { key } = (await ui.findAll({ type: 'Button' })).find((b: any) => b.props.label === 'Send 1 of 3').props
    const sent = ui.press({ key })
    await kit.reply($, FIGS)
    expect(kit.asked[0].prompt).not.toContain('Which apples')
    expect(kit.asked[0].prompt).toContain('Which pears')
    letIn()
    await sent
  })
})

describe('something to do is not a decision', () => {
  test('its steps are listed above the prompt, and Explain does not speak of deciding', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, MAILING)
    const ui = await band($)
    expect((await words(ui)).filter((text: string) => /^\d\./.test(text))).toEqual([
      '1. Click your name at the top right, then Settings > Email. Open and click tracking should be off.',
      '2. Open the "Newsletter" form, then Settings > Incentive.',
      "3. Look down your subscribers for any address you don't recognise.",
    ])
    await press(ui, 'Explain')
    expect(submitted[0]).toMatch(/^Can you explain this more simply\? I'm not sure what I need to do, and I haven't done it yet\.\n\n\*\*Check three things in the mailing list\.\*\*/)
  })

  test('steps under a line that asks something get Done, not a button each', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, CHECK)
    const ui = await band($)
    expect(await labels(ui)).toEqual(['More', 'Hide', 'Done', 'Answer', 'Explain', 'Dismiss'])
    expect((await words(ui)).filter((text: string) => /^\d\./.test(text))).toHaveLength(5)
    await press(ui, 'Done')
    expect(submitted).toEqual(['**Check 1: do people have to confirm their address?**\nDone'])
  })

  test('steps may start by opening something', async ($, on) => {
    const { reply } = engine(on)
    await reply($, '**Needs you**\n- Is tracking off?\n  1. Open Settings.\n  2. Click Email.')
    expect(await labels(await band($))).toContain('Done')
  })

  for (const [question, choices] of [
    ['Which should I do first?', ['Run the tests', 'Open the pull request']],
    ['Did it open?', ['Yes', 'No, click did nothing']],
    ['How did you drag?', ['Click and drag with the mouse', 'A two-finger swipe']],
    ['Ready to run the migration?', ['Run it now', 'Wait until tonight']],
    ['Can I open it to everyone now?', ['Open it to everyone', 'Close it until Monday']],
    ['Are you happy with the new page?', ['Go to production', 'Go back to the old one']],
    ['Which is quicker?', ['Click the icon', 'Press the key']],
    ['Is it ready to go?', ['Press on (recommended)', 'Check it again']],
    ['Did that work?', ['Yes', 'Click failed']],
    ['Is it ready?', ['Open it to everyone (recommended)', 'Close it until Monday']],
    ['Can they open too?', ['Open all three, as built (recommended for the first)', 'Open the first only']],
    ['Is that how it went?', ['Click and drag, yes', 'Something else happened']],
  ] as const) {
    test(`answers that sound like steps are still answers: ${question} ${choices[0]}`, async ($, on) => {
      const { reply } = engine(on)
      await reply($, `**Needs you**\n- ${question}\n${choices.map((choice, i) => `  ${i + 1}. ${choice}`).join('\n')}`)
      expect(await labels(await band($))).not.toContain('Done')
    })
  }

  test('a question to answer in words is not something to decide either', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, '**Needs you**\n- What is her email address?')
    await press(await band($), 'Explain')
    expect(submitted[0]).toBe("Can you explain this more simply before I answer it? This isn't my answer.\n\nWhat is her email address?")
  })

  test('a wrapped step is one line, a list with code waits for More, and More does not list it twice', async ($, on) => {
    const { reply } = engine(on)
    await reply($, '**Needs you**\n- Set up the Mac:\n  1. Click your name at\n     the top right.\n  2. Sign out.\n\n  Then tell me.')
    const ui = await band($)
    expect((await words(ui)).slice(2)).toEqual(['1. Click your name at the top right.', '2. Sign out.'])
    await press(ui, 'More')
    expect((await words(ui)).slice(1)).toEqual([])
    await $.prompt.submit({ text: 'done', wait: false, origin: { kind: 'composer' } })
    await reply($, '**Needs you**\n- Set it up:\n  1. Run this:\n     ```\n     make\n     ```\n  2. Stop.')
    expect((await words(await band($))).slice(1)).toEqual(['Set it up:'])
  })

  test('a long list says how many lines are left, and nested lines wait for More', async ($, on) => {
    const { reply } = engine(on)
    await reply($, `**Needs you**\n- Set up the Mac:\n${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `  ${n}. Step ${n}\n     - detail`).join('\n')}`)
    const all = await words(await band($))
    expect(all.slice(2)).toEqual(['1. Step 1', '2. Step 2', '3. Step 3', '4. Step 4', '5. Step 5', '6. Step 6', 'and 2 more'])
  })
})

describe('a question cut short', () => {
  for (const columns of [60, 80, 120]) {
    test(`keeps the question in sight at ${columns} columns`, async ($, on) => {
      const { reply } = engine(on)
      await reply($, '**Needs you**\n- The nightly build has been slow for a week because its cache fills up and nothing trims it between runs. Clearing it makes the next build slow, about forty minutes, and each one after it back to six. The other builds share the cache. Shall I clear it?')
      const text = (await words(await band($, columns)))[1]
      expect(text).toMatch(/^The nightly build has been slow .* … Shall I clear it\?$/)
      expect(text.length <= (columns - 8) * 3).toBe(true)
    })
  }

  test('still opens with what it is about', async ($, on) => {
    const { reply } = engine(on)
    await reply($, MAILING)
    const ui = await band($)
    await press(ui, 'Next')
    expect(await words(ui)).toContain('Choose the words people see after signing up. The page says "You\'re on the list. Check your email and confirm your address to keep your place." … Which should it say?')
  })

  test('cuts a long first sentence between words, and never past the limit', async ($, on) => {
    const { reply } = engine(on)
    await reply($, `**Needs you**\n- The build ${'is slow and '.repeat(30)}late. Shall I clear the cache?`)
    const text = (await words(await band($)))[1]
    expect(text).toMatch(/^The build is slow .*(is|slow|and) … Shall I clear the cache\?$/)
    expect(text.length <= 240).toBe(true)
  })

  test('is the question alone when that leaves no room', async ($, on) => {
    const { reply } = engine(on)
    const asks = `Shall I ${'really '.repeat(40)}go?`
    await reply($, `**Needs you**\n- It is late. ${asks}`)
    expect((await words(await band($)))[1]).toBe(asks)
  })
})
