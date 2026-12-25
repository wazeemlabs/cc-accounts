// The Claude in Chrome extension after a move to another account.
//
// The extension is signed in to one claude.ai account, and Claude Code lists
// only the browsers whose extension is signed in to the account and
// organization it runs on itself: "the extension is signed in to a different
// claude.ai account or organization than Claude Code" is the documented cause
// of "Browser extension is not connected" (code.claude.com/docs/en/chrome,
// read 2026-11-18). Another seat of the same organization is another account,
// so a conversation that moves loses its browser, with no setting that keeps
// it. What the plugin can do is say so, to a conversation that used one.

const TOOL = 'mcp__claude-in-chrome__'

export function usesBrowser(tool: string): boolean {
  return tool.startsWith(TOOL)
}

// What a conversation that used the browser tools is told after a move to `to`.
export function browserText(to: string): string {
  return `This conversation used the Claude in Chrome tools, and the extension is tied to one account: they work here only through ` +
    `a Chrome profile whose extension is signed in to the ${to} account. Before the next browser step call list_connected_browsers ` +
    `and select one; if none is listed, tell the person which account's browser is needed and do not try again.`
}

// The pages a conversation has open through a Playwright MCP server.
//
// The server keeps them for one connection and closes them, or lets go of
// them for good, when the process that opened them ends; the reopened
// conversation gets a blank page and whatever was typed is gone (2026-12-25:
// a restart after compaction closed a filled-in form that waited for the
// person's yes). So a restart, which can wait, waits until they are closed. A
// move does not, since its account may have nothing left, and says so.

const PLAYWRIGHT = /^mcp__(\w*playwright[\w-]*)__browser_(\w+)$/
// What browser_tabs answers once the last tab is closed (@playwright/mcp 0.0.88).
const NONE_OPEN = '### Result\nNo open tabs.'

// Which servers hold open pages, after a call of `tool` answered `text`. A
// call that failed is not passed here: it leaves what was open as it was.
export function pagesAfter(open: ReadonlySet<string>, tool: string, text: string): ReadonlySet<string> {
  const [, server, action] = PLAYWRIGHT.exec(tool) ?? []
  if (server === undefined) return open
  const closed = action === 'close' || (action === 'tabs' && text.startsWith(NONE_OPEN))
  if (open.has(server) !== closed) return open
  const after = new Set(open)
  if (closed) after.delete(server)
  else after.add(server)
  return after
}

// What a conversation with open pages is told after a move.
export const PAGES_TEXT =
  'The move closed the pages this conversation had open in the Playwright browser, and what was typed in them and not sent is gone. ' +
  'Open the page again, and check what was already sent before you send anything.'
