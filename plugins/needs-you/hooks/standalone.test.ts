import { describe, expect, mock, test } from 'claude-code/testing'
import { dealtIn } from './repeats'
import { blocksOf } from './section'

const NONE = '{"why": "", "repeats": []}'
const SAME = '{"why": "Both ask it.", "repeats": [{"earlier": 1, "new": 1}]}'

const FULL = [
  '**Needs you**',
  '',
  '- **When should an injury close?**',
  '',
  '  The app goes easier on a runner while an injury is open. I would close it when **both** are true:',
  '',
  '  1. They are back to normal training.',
  '  2. It has not hurt in that time.',
  '',
  '  | Runner | Result |',
  '  |---|---|',
  '  | Anna | Closes in May |',
  '',
  '  Does that cover it?',
  '  1. Yes, build it (recommended)',
  '  2. Close it on the first pain-free run',
].join('\n')
const THIN = '**Needs you**\n\n- When an injury closes. The details are in my message above. Does that cover it?\n  1. Yes, build it (recommended)\n  2. Close it on the first pain-free run'
const OPENED = '**Needs you**\n\n- Still open: when an injury closes, with every case, the rule for beginners and the case against it set out in my message above, along with Anna, a beginner and a sore Achilles, who each show how it would work for a real runner, and what would happen to their plans in each of the weeks after it. Does that cover it?\n  1. Yes, build it (recommended)\n  2. Close it on the first pain-free run'
const COMMAND = '**Needs you**\n\n- **Save the key.** Run this:\n\n  ```bash\n  security add-generic-password -w\n  ```'
/** Its background is not indented under its bullet. */
const LOOSE = '**Needs you**\n\n- **Which milestone?**\n\nThere are two of them, and a bug fits either.\n\nShall I use the first?\n1. Yes, the first (recommended)\n2. The second\n\nEverything else is done.'

function engine(on: any) {
  const last = { text: '' }
  const submitted: string[] = []
  const notes: any[] = []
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
    notes.push(e.context)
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
    notes,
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


const rob = ($: any, text: string) => $.prompt.submit({ text, origin: { kind: 'composer' } })
const drawn = async (ui: any) => (await ui.findAll({ type: 'Markdown' })).map((one: any) => one.props.text).join('\n')
const chat = ($: any, text: string) => $.ui.mount({ plugin: 'needs-you', surface: 'desktop', component: 'AssistantMessage', props: { text } })

describe('the box holds all of a question', () => {
  test('its background, lists, table and question, as written, with no More', async ($, on) => {
    const { reply } = engine(on)
    await reply($, FULL)
    const ui = await band($)
    const text = await drawn(ui)
    expect(await words(ui)).toContain('When should an injury close?')
    for (const part of ['**both**', '2. It has not hurt in that time.', '| Anna | Closes in May |', 'Does that cover it?']) expect(text).toContain(part)
    expect(text).toMatch(/^The app/)
    expect(await labels(ui)).toEqual(['Hide', 'Dismiss', 'Yes, build it', 'Close it on the first pain-free run'])
  })

  test('a command to run', async ($, on) => {
    const { reply } = engine(on)
    await reply($, COMMAND)
    const ui = await band($)
    expect(await drawn(ui)).toContain('```bash\nsecurity add-generic-password -w\n```')
    expect(await labels(ui)).toEqual(['Hide', 'Dismiss', 'Done'])
  })

  test('background that was not indented, up to its choices and no further', async ($, on) => {
    const { reply } = engine(on)
    await reply($, LOOSE)
    const ui = await band($)
    expect(await drawn(ui)).toContain('There are two of them')
    expect(await drawn(ui)).not.toContain('Everything else is done.')
    expect(await labels(ui)).toContain('Yes, the first')
  })

  test('two questions whose background was not indented, and a plain one after them', async ($, on) => {
    const { reply } = engine(on)
    await reply($, `${LOOSE.replace('\n\nEverything else is done.', '')}\n\n- **The day?**\n\nEither suits.\n\nMonday?\n1. Yes, Monday (recommended)\n\n- Restart it.\n\nDone otherwise.`)
    const ui = await band($)
    expect(await words(ui)).toContain('1 of 3')
    expect(await labels(ui)).toContain('Yes, the first')
    await press(ui, 'Next')
    expect(await drawn(await band($))).toContain('Either suits.')
    expect(await labels(await band($))).toContain('Yes, Monday')
  })

  test('one choice is enough when it is recommended', async ($, on) => {
    const { reply } = engine(on)
    await reply($, '**Needs you**\n- **The release.** It is ready. Shall I publish it?\n  1. Yes, publish it (recommended)')
    expect(await labels(await band($))).toEqual(['Hide', 'Dismiss', 'Yes, publish it'])
  })
})

describe('the chat keeps a line', () => {
  const REPLY = `${FULL}\n\n# Notes`

  test('with the title while it is open, and all of it once he has answered', async ($, on) => {
    const { reply } = engine(on)
    await reply($, REPLY)
    const open = await chat($, REPLY)
    expect(await words(open)).toContain('When should an injury close?')
    expect(await drawn(open)).toBe('# Notes')
    await press(await band($), 'Yes, build it')
    const after = await chat($, REPLY)
    expect(await drawn(after)).toContain('| Anna | Closes in May |')
    expect(await labels(after)).toEqual(['Hide', 'Reopen'])
    await press(after, 'Hide')
    expect(await drawn(await chat($, REPLY))).toBe('# Notes')
    await press(await chat($, REPLY), 'Show')
    expect(await drawn(await chat($, REPLY))).toContain('| Anna |')
  })

  test('all of it when he answers by typing', async ($, on) => {
    const { reply, judge } = engine(on)
    await reply($, REPLY)
    judge.says = '{"why": "", "dealt": [1]}'
    await rob($, 'yes, build it')
    await reply($, 'Building.')
    expect(await drawn(await chat($, REPLY))).toContain('| Anna |')
  })

  test('and stays a line when it is dismissed, or asked again since', async ($, on) => {
    const { reply, judge } = engine(on)
    await reply($, THIN)
    judge.says = SAME
    await reply($, FULL)
    expect(await drawn(await chat($, THIN))).toBe('')
    await press(await band($), 'Dismiss')
    expect(await drawn(await chat($, FULL))).toBe('')
  })

  test('a press ends at once while a turn is under way, and the chat says the answer is waiting', async ($, on) => {
    const { reply, hold, submitted } = engine(on)
    await reply($, REPLY)
    let letIn = () => {}
    hold.until = new Promise<void>(done => (letIn = done))
    await press(await band($), 'Yes, build it')
    expect(submitted).toEqual([])
    const waiting = await chat($, REPLY)
    expect(await drawn(waiting)).toContain('| Anna |')
    expect(await words(waiting)).toContain('Your answer goes in as soon as Claude has finished this turn.')
    letIn()
    for (let i = 0; i < 50 && submitted.length === 0; i++) await Promise.resolve()
    expect(submitted).toHaveLength(1)
  })

  test('an answer sends the title and the question, not the background', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, FULL)
    await press(await band($), 'Yes, build it')
    expect(submitted).toEqual(['When should an injury close? Does that cover it?\nYes, build it'])
  })
})

describe('the version he can answer from stays', () => {
  test('when background work asks again in less', async ($, on) => {
    const { reply, judge } = engine(on)
    await reply($, FULL)
    judge.says = SAME
    await reply($, THIN)
    const ui = await band($)
    expect(await words(ui)).not.toContain('1 of 2')
    expect(await drawn(ui)).toContain('| Anna |')
  })

  test('when it is only put as still open, even after he has said something', async ($, on) => {
    const { reply, judge } = engine(on)
    await reply($, FULL)
    await rob($, 'how is it going?')
    judge.says = SAME
    await reply($, OPENED)
    expect(await drawn(await band($))).toContain('| Anna |')
  })

  test('but gives way to a shorter one written after he spoke', async ($, on) => {
    const { reply, judge } = engine(on)
    await reply($, FULL)
    judge.says = '{"why": "", "dealt": []}'
    await rob($, 'what about Leo?')
    judge.says = SAME
    await reply($, THIN)
    const ui = await band($)
    expect(await drawn(ui)).toContain('in my message above')
    expect(await words(ui)).not.toContain('1 of 2')
  })

  test('and to a fuller one from background work', async ($, on) => {
    const { reply, judge } = engine(on)
    await reply($, THIN)
    judge.says = SAME
    await reply($, FULL)
    expect(await drawn(await band($))).toContain('| Anna |')
    expect(await words(await band($))).not.toContain('1 of 2')
  })
})

describe('typing', () => {
  for (const says of ['{"why": "", "dealt": []}', 'no idea']) {
    test(`about something else in the prompt box leaves it open when the model says ${says}`, async ($, on) => {
      const { reply, judge } = engine(on)
      await reply($, FULL)
      judge.says = says
      await rob($, "how's it going?")
      await reply($, 'Nearly there.')
      expect(await drawn(await band($))).toContain('| Anna |')
    })
  }

  test('an answer in the prompt box closes the one it answers and no other', async ($, on) => {
    const { reply, judge } = engine(on)
    await reply($, FULL)
    await reply($, COMMAND)
    judge.says = '{"why": "", "dealt": [2]}'
    await rob($, 'I have saved the key')
    await reply($, 'Thanks.')
    const ui = await band($)
    expect(await drawn(ui)).toContain('| Anna |')
    expect(await words(ui)).not.toContain('1 of 2')
  })
})

describe('a message typed while questions wait', () => {
  test('tells Claude and the model which was in front of him, and leaves his words alone', async ($, on) => {
    const { reply, submitted, notes, asked } = engine(on)
    await reply($, FULL)
    await reply($, COMMAND)
    await press(await band($), 'Next')
    asked.length = 0
    await rob($, 'why?')
    await reply($, 'Because.')
    expect(submitted).toEqual(['why?'])
    expect(notes[0]).toHaveLength(1)
    expect(notes[0][0]).toContain('"Save the key"')
    expect(asked[0].prompt).toContain('Request 2 was the one in front of them.')
  })

  test('says nothing when nothing is open or the box is folded', async ($, on) => {
    const { reply, notes } = engine(on)
    await rob($, 'hello')
    await reply($, FULL)
    await press(await band($), 'Hide')
    await rob($, 'hello again')
    expect(notes).toEqual([undefined, undefined])
  })
})

describe('several questions', () => {
  const PAIR = '**Needs you**\n- Ship it?\n  1. Yes (recommended)\n  2. No\n- Which day?\n  1. Monday (recommended)\n  2. Friday'

  test('the last answer sends them all, with no button for it', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, PAIR)
    expect(await labels(await band($))).toEqual(['Back', 'Next', 'Hide', 'Dismiss', 'Yes', 'No'])
    await press(await band($), 'No')
    expect(submitted).toEqual([])
    expect(await labels(await band($))).toEqual(['Back', 'Next', 'Hide', 'Dismiss', 'Monday', 'Friday', 'Send 1 of 2'])
    await press(await band($), 'Friday')
    expect(submitted).toEqual(['Ship it?\nNo\n\nWhich day?\nFriday'])
    expect(await labels(await band($))).toEqual([])
  })

  test('across two replies', async ($, on) => {
    const { reply, submitted } = engine(on)
    await reply($, FULL)
    await reply($, PAIR)
    for (const label of ['Yes, build it', 'Yes', 'Monday']) await press(await band($), label)
    expect(submitted).toEqual(['When should an injury close? Does that cover it?\nYes, build it\n\nShip it?\nYes\n\nWhich day?\nMonday'])
  })
})

test('only places that were offered are taken from the model', () => {
  expect(dealtIn('{"why": "", "dealt": [2, 1, 2]}', 2)).toEqual([1, 0])
  for (const answer of ['{"dealt": [3]}', '{"dealt": [0]}', '{"dealt": ["1"]}', '{}', 'yes']) expect(dealtIn(answer, 2)).toEqual([])
})

test('Markdown is cut between its blocks, never inside code or a list', () => {
  expect(blocksOf('One\ntwo\n\n1. A\n\n   more of A\n2. B\n\n```\nx\n\ny\n```\n\nEnd')).toEqual(['One\ntwo', '1. A\n\n   more of A\n2. B', '```\nx\n\ny\n```', 'End'])
})
