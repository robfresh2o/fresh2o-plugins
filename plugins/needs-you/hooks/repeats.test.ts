import { describe, expect, mock, test } from 'claude-code/testing'
import { dealtPrompt, repeatsIn } from './repeats'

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
const SAME = '{"why": "Both ask it.", "repeats": [{"earlier": 1, "new": 1, "newSaysMore": false}]}'
const NONE = '{"why": "", "repeats": []}'

function engine(on: any) {
  const last = { text: '' }
  const submitted: string[] = []
  const asked: any[] = []
  /** What the model says next, or a refusal to be asked at all. */
  const judge: { says: string; once?: string; isBlocked?: boolean; fails?: boolean; before?: () => Promise<unknown> } = { says: NONE }
  const clock = mock.clock(on)
  on('turn.complete', () => ({ text: last.text }))
  on('turn.start', (_$: unknown, e: any) => ({ turnId: e.turnId }))
  /** The prompts that have gone in since the last turn began, which the next one starts with. */
  let entered: string[] = []
  /** Holds a prompt back, as a turn under way does. */
  const hold: { until?: Promise<void> } = {}
  on('prompt.submit', async (_$: unknown, e: any) => {
    await hold.until
    submitted.push(e.text)
    entered.push(e.text)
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
    clock,
    hold,
    judge,
    asked,
    submitted,
    reply: async ($: any, text: string) => {
      last.text = text
      await $.turn.start({ text: entered.join('\n\n'), turnId: 't1' })
      entered = []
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
/** What is drawn to read: the plain text, less the row the engine draws beneath, then the Markdown. */
const words = async (ui: any) => {
  const found = [...(await ui.findAll({ type: 'Text' })), ...(await ui.findAll({ type: 'Markdown' }))]
  return found.map((one: any) => one.text).filter((text: string) => text !== 'engine')
}
const press = async (ui: any, label: string) => ui.press({ key: (await ui.findAll({ type: 'Button' })).find((b: any) => b.props.label === label)?.props.key })

describe('a question asked again in other words', () => {
  test('four askings of one question leave the fullest, and one answer goes', async ($, on) => {
    const { reply, judge, submitted } = engine(on)
    judge.says = SAME
    for (const text of RESTART) await reply($, text)
    const ui = await band($)
    const drawn = await words(ui)
    expect(drawn.slice(0, 2)).toEqual(['Needs you', expect.stringMatching(/^This is a good time to restart the Claude app\./)])
    expect(await labels(ui)).toEqual(['Hide', 'Dismiss', '1', '2'])
    await press(ui, '2')
    expect(submitted).toEqual(['This is a good time to restart the Claude app. Do you want to restart tonight?\nNot tonight, carry on'])
    expect(await labels(await band($))).toEqual([])
  })

  test('only the item asked again goes', async ($, on) => {
    const { reply, judge } = engine(on)
    await reply($, TWO)
    judge.says = SAME
    await reply($, APPLES_AGAIN)
    const ui = await band($)
    expect(await words(ui)).toEqual(['Needs you', '1 of 2', 'Water the plants.'])
    await press(ui, 'Next')
    expect(await words(ui)).toEqual(['Needs you', '2 of 2', 'The shop shuts at six. Is it Braeburn or Russet?'])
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
    judge.says = '{"why": "", "repeats": [{"earlier": 1, "new": 1, "newSaysMore": false}], "dealt": [1, 2]}'
    judge.before = async () => {
      judge.before = undefined
      await $.prompt.submit({ text: 'Not tonight', wait: false, origin: { kind: 'composer' } })
    }
    await reply($, RESTART[1]!)
    expect(submitted).toEqual(['Not tonight'])
    // The message closed both, so there is only the offer to open them again.
    expect(await labels(await band($))).toEqual(['Reopen', 'OK'])
  })

  /** The same question again, in far fewer words. */
  const SHORT = '**Needs you**\n\n- Restart the Claude app tonight?\n  1. Yes (recommended)\n  2. Not tonight'

  test('one that asks two at once in fewer words than one of them goes, or stays beside them if it says more', async ($, on) => {
    const { reply, judge } = engine(on)
    await reply($, RESTART[0]!)
    await reply($, '**Needs you**\n- Restart it?\n  1. Yes\n  2. No')
    judge.says = '{"why": "", "repeats": [{"earlier": 1, "new": 1, "newSaysMore": false}, {"earlier": 2, "new": 1, "newSaysMore": false}]}'
    await reply($, SHORT)
    expect((await words(await band($)))[1]).toBe('1 of 2')
    judge.says = judge.says.replace('false', 'true')
    await reply($, SHORT)
    expect((await words(await band($)))[1]).toBe('1 of 3')
  })

  test('a shorter one written after he answered another takes its place, and one from background work after that does not', async ($, on) => {
    const { reply, judge } = engine(on)
    await reply($, `${RESTART[0]}\n- Water the plants.`)
    const ui = await band($)
    await press(ui, 'Next')
    await press(ui, 'Done')
    await press(ui, 'Send 1 of 2')
    judge.says = SAME
    await reply($, SHORT)
    expect(await words(await band($))).toEqual(['Needs you', 'Restart the Claude app tonight?'])
    await reply($, '**Needs you**\n- Restart it?\n  1. Yes\n  2. No')
    expect(await words(await band($))).toEqual(['Needs you', 'Restart the Claude app tonight?'])
  })

  test('an answer from the model is read strictly', () => {
    expect(repeatsIn('{"why": "Same {thing}.", "repeats": [{"earlier": 2, "new": 1}, {"earlier": 2, "new": 2}, {"earlier": 1, "new": 2}]}', 2, 2)).toEqual([{ earlier: 1, fresh: 0, saysMore: true }, { earlier: 0, fresh: 1, saysMore: true }])
    expect(repeatsIn(`\`\`\`json\n${SAME}\n\`\`\``, 1, 1)).toEqual([{ earlier: 0, fresh: 0, saysMore: false }])
    expect(repeatsIn(SAME.replace('false', '"no"'), 1, 1)).toEqual([{ earlier: 0, fresh: 0, saysMore: true }])
    for (const text of ['', '{"repeats": "1"}', '{"repeats": [1]}', '{"repeats": [null]}', '{"repeats": [{"earlier": 0, "new": 1}]}', '{"repeats": [{"earlier": 1.5, "new": 1}]}', '{"repeats": [{"earlier": 3, "new": 1}]}', '{"repeats": [{"earlier": 1}]}', '{"repeats": [{"earlier": 1, "new": 1}'])
      expect(repeatsIn(text, 2, 2)).toEqual([])
  })
})

/** Two questions in one reply, of which the first asks TONIGHT again, and in more words. */
const EVENING = '**Needs you**\n- Do you want me to restart the Claude app for you this evening?\n  1. Yes (recommended)\n  2. No\n- Which pears?\n  1. Comice (recommended)\n  2. Conference'
const TONIGHT = '**Needs you**\n- Do you want to restart the app tonight?\n  1. Yes (recommended)\n  2. No'
const FIGS = '**Needs you**\n- Which figs?\n  1. Black (recommended)\n  2. Green'

describe('while the model decides', () => {
  /** What he does before the answer lands. */
  const during = async ($: any, on: any, first: string, second: string, act: (kit: ReturnType<typeof engine>) => Promise<unknown>, says = SAME) => {
    const kit = engine(on)
    await kit.reply($, first)
    kit.judge.says = says
    const acted = new Promise<void>((done, fail) => {
      kit.judge.before = async () => {
        kit.judge.before = undefined
        await act(kit).then(done, fail)
      }
    })
    await kit.reply($, second)
    await acted
    // What the model says is acted on after that, and nothing in the test waits for it.
    await new Promise(resolve => (globalThis as any).setTimeout(resolve, 30))
    return kit
  }

  test('a new question dismissed leaves the earlier one, whatever else its reply asks', async ($, on) => {
    await during($, on, TONIGHT, EVENING, async () => {
      const ui = await band($)
      while (!(await words(ui)).includes('Do you want me to restart the Claude app for you this evening?')) await press(ui, 'Next')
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
    expect((await words(ui)).slice(0, 3)).toEqual(['Needs you', '1 of 2', expect.stringMatching(/^This is a good time/)])
    await press(ui, 'Next')
    expect(await words(ui)).toEqual(['Needs you', '2 of 2', 'Which figs?'])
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

describe('what a typed message deals with', () => {
  const type = ($: any, text: string) => $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })

  test('two messages sent before the model has answered can both be taken back', async ($, on) => {
    const { reply, judge, clock } = engine(on)
    await reply($, FIGS)
    await reply($, TONIGHT)
    judge.once = '{"why": "", "dealt": [1]}'
    judge.says = '{"why": "", "dealt": [2]}'
    await type($, 'black')
    await type($, 'not tonight')
    await clock.advance(1)
    await clock.settle()
    const ui = await band($)
    expect(await words(ui)).toEqual(['Your message closed 2 questions.'])
    await press(ui, 'Reopen')
    expect(await words(await band($))).toContain('1 of 2')
  })

  test('the model is not asked about a question whose answer goes with it', async ($, on) => {
    const { reply, asked, clock } = engine(on)
    await reply($, TWO)
    const ui = await band($)
    await press(ui, 'Next')
    await press(ui, 'Done')
    await type($, 'what do they cost?')
    await clock.advance(1)
    await clock.settle()
    expect(asked).toHaveLength(1)
    expect(asked[0].prompt).toContain('Which apples')
    expect(asked[0].prompt).not.toContain('Water the plants.')
  })

  test('the first request can be the one in front of him, or none', () => {
    expect(dealtPrompt(['One?', 'Two?'], 'yes', 0)).toContain('Request 1 was the one in front of them.')
    expect(dealtPrompt(['One?', 'Two?'], 'yes', -1)).not.toContain('in front of them')
  })
})

describe('something to do is not a decision', () => {
  test('its steps are drawn with Done, and the question beside it with its choices', async ($, on) => {
    const { reply } = engine(on)
    await reply($, MAILING)
    const ui = await band($)
    expect((await words(ui)).join('\n').split('\n').filter((line: string) => /^\d\./.test(line))).toEqual([
      '1. Click your name at the top right, then **Settings > Email**. Open and click tracking should be off.',
      '2. Open the "Newsletter" form, then **Settings > Incentive**.',
      "3. Look down your subscribers for any address you don't recognise.",
    ])
    expect(await labels(ui)).toEqual(['Back', 'Next', 'Hide', 'Dismiss', 'Done'])
    await press(ui, 'Next')
    expect((await words(ui)).join('\n')).toContain('Which should it say?')
    expect(await labels(ui)).toEqual(['Back', 'Next', 'Hide', 'Dismiss', '1', '2'])
  })

  test('steps under a line that asks something get Done, not a button each', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, CHECK)
    const ui = await band($)
    expect(await labels(ui)).toEqual(['Hide', 'Dismiss', 'Done'])
    expect((await words(ui)).join('\n').split('\n').filter((line: string) => /^\d\./.test(line))).toHaveLength(5)
    await press(ui, 'Done')
    expect(submitted).toEqual(['Check 1: do people have to confirm their address?\nDone'])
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
      expect(await labels(await band($))).toHaveLength(2 + choices.length)
      expect(await labels(await band($))).not.toContain('Done')
    })
  }

  test('a question to answer in words has no button for it', async ($, on) => {
    const { reply } = engine(on)
    await reply($, '**Needs you**\n- What is her email address?')
    expect(await labels(await band($))).toEqual(['Hide', 'Dismiss'])
  })
})
