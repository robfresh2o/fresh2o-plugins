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

function engine(on: any) {
  const last = { text: '' }
  const submitted: string[] = []
  const asked: any[] = []
  /** What the model says next, or a refusal to be asked at all. */
  const judge: { says: string; isBlocked?: boolean; fails?: boolean; before?: () => Promise<unknown> } = { says: '{"repeats": []}' }
  const clock = mock.clock(on)
  on('turn.complete', () => ({ text: last.text }))
  on('prompt.submit', (_$: unknown, e: any) => {
    submitted.push(e.text)
    return e
  })
  on('model.complete', async (_$: unknown, e: any) => {
    asked.push(e)
    await judge.before?.()
    if (judge.isBlocked) throw new Error('blocked')
    const usage = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
    return { value: judge.fails ? { isAnswered: false, reason: 'aborted', usage } : { isAnswered: true, text: judge.says, usage } }
  })
  on('ui.render', ($: any, e: any) => $.ui.resolve(e).Text({ children: 'engine' }))
  return {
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

const band = ($: any) =>
  $.ui.mount({
    plugin: 'needs-you',
    surface: 'desktop',
    component: 'AbovePrompt',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 20, bodyColumns: 120, scroll: { offset: 0, bodyRows: 20 }, view: {} },
  })
const labels = async (ui: any) => (await ui.findAll({ type: 'Button' })).map((b: any) => b.props.label)
/** The plain text drawn, less the row the engine draws beneath. */
const words = async (ui: any) => (await ui.findAll({ type: 'Text' })).map((one: any) => one.text).filter((text: string) => text !== 'engine')
const press = async (ui: any, label: string) => ui.press({ key: (await ui.findAll({ type: 'Button' })).find((b: any) => b.props.label === label)?.props.key })

describe('a question asked again in other words', () => {
  test('four askings of one question leave one, and one answer goes', async ($, on) => {
    const { reply, judge, submitted } = engine(on)
    judge.says = '{"repeats": [1]}'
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
    judge.says = '{"repeats": [1]}'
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
    judge.says = '{"repeats": [1]}'
    await reply($, APPLES_AGAIN)
    expect(await words(await band($))).toContain('1 of 2')
    const ui = await band($)
    if (!(await labels(ui)).includes('Show the earlier one this replaced')) await press(ui, 'Next')
    await press(ui, 'Show the earlier one this replaced')
    expect((await words(await band($))).some((text: string) => / of 3$/.test(text))).toBe(true)
  })

  test('what a question replaced goes on to the one that repeats it word for word', async ($, on) => {
    const { reply, judge } = engine(on)
    judge.says = '{"repeats": [1]}'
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
    expect(asked[0].model).toBe('haiku')
    expect(asked[0].prompt).toContain('<request number="1">\n- This is a good time')
    expect(asked[0].prompt).toContain("<new>\n- It's still a good time")
  })

  for (const [what, set] of [
    ['finds no repeat', {}],
    ['answers something else', { says: 'They look alike to me.' }],
    ['names one that is not there', { says: '{"repeats": [1, 9]}' }],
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
    judge.says = '{"repeats": [1]}'
    await reply($, '**Needs you**\n- Something else entirely.')
    expect(asked[0].prompt).not.toContain('Which apples')
  })

  test('a question answered while the model was asked is not answered twice', async ($, on) => {
    const { reply, judge, submitted } = engine(on)
    await reply($, RESTART[0]!)
    judge.says = '{"repeats": [1]}'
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
    expect(repeatsIn('{"repeats": [2, 2, 1]}', 2)).toEqual([1, 0])
    expect(repeatsIn('```json\n{"repeats": [1]}\n```', 1)).toEqual([0])
    for (const text of ['', '{"repeats": "1"}', '{"repeats": [0]}', '{"repeats": [1.5]}', '{"repeats": [3]}', '{"repeats": [1']) expect(repeatsIn(text, 2)).toEqual([])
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

  for (const [question, choices] of [
    ['Which should I do first?', ['Run the tests', 'Open the pull request']],
    ['Did it open?', ['Yes', 'No, click did nothing']],
    ['How did you drag?', ['Click and drag with the mouse', 'A two-finger swipe']],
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

  test('a long list says how many lines are left, and nested lines wait for More', async ($, on) => {
    const { reply } = engine(on)
    await reply($, `**Needs you**\n- Set up the Mac:\n${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `  ${n}. Step ${n}\n     - detail`).join('\n')}`)
    const all = await words(await band($))
    expect(all.slice(2)).toEqual(['1. Step 1', '2. Step 2', '3. Step 3', '4. Step 4', '5. Step 5', '6. Step 6', 'and 2 more'])
  })
})

describe('a question cut short', () => {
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
