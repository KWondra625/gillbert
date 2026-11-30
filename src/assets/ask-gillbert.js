// Ask Gillbert — page-specific settings. Shared send/scroll/focus behavior lives in chat-shell.js
// via initChatShell(); reply rendering (Markdown, sanitized last) in chat-render.js, shared with
// Chat History; identity resolution (loggedInAnglerIdPromise) comes from chat-identity.js.

initChatShell({
  apiPath: 'ask-gillbert',
  sessionKey: 'gillbert_ask_session',
  renderGillbertReply: text => renderAskReply(text, 'from=ask-gillbert'),
  logLabel: 'Ask',
  getExtraBody: async () => ({ loggedInAnglerId: await loggedInAnglerIdPromise }),
});
