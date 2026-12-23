/** A Needs you section that Rob has not finished with. Items are named by their place in it. */
export type Ask = {
  section: string
  /** The items answered, or asked again since in a newer section. */
  done: number[]
  /** The items whose answer is on its way, until Claude has it or the engine refuses it. */
  sending: number[]
  /** The choice pressed on each item that Claude does not have yet. */
  picks: Record<string, number>
  /** The items Rob has asked to have explained, until the next reply. */
  explaining: number[]
  /** The items of older sections taken off the screen because the item `by` asks them again in other words. Oldest first. */
  replaced?: Replaced[]
}

export type Replaced = { by: number; section: string; item: number }

export type Asks = {
  /** Oldest first. */
  open: Ask[]
  /** What Rob's last typed message closed, so that he can take it back. */
  closed: Ask[]
  /** Whether the asks above the prompt are folded to one line. */
  isFolded: boolean
  /**
   * The question he has turned to above the prompt, and whether he has asked for all of it. Without
   * one, the first with no pick shows.
   */
  at?: { section: string; item: number; isFull: boolean }
}

declare module 'claude-code' {
  interface PluginState {
    'needs-you': { asks: Asks }
  }
}
