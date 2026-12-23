/** A Needs you section that Rob has not finished with. Items are named by their place in it. */
export type Ask = {
  section: string
  /** Whether its box is likely off the screen, so it is drawn above the prompt as well. */
  isBuried: boolean
  /** The items answered, or asked again since in a newer section. */
  done: number[]
  /** The choice pressed on each item and not sent yet. */
  picks: Record<string, number>
  /** The items Rob has asked to have explained, until the next reply. */
  explaining: number[]
}

export type Asks = {
  /** Oldest first. */
  open: Ask[]
  /** What Rob's last typed message closed, so that he can take it back. */
  closed: Ask[]
  /** Whether the asks above the prompt are folded to one line. */
  isFolded: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'needs-you': { asks: Asks }
  }
}
