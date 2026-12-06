// Catch Chat — page-specific settings. Shared send/scroll/focus behavior lives in chat-shell.js
// via initChatShell(); reply rendering in chat-render.js (shared with Chat History); identity
// resolution (loggedInAnglerIdPromise) comes from chat-identity.js.

initChatShell({
  apiPath: 'catch-conversation',
  sessionKey: 'gillbert_chat_session',
  renderGillbertReply: text => renderCatchChatReply(text, 'from=catch-chat'),
  logLabel: 'Chat',
  getExtraBody: async () => ({ loggedInAnglerId: await loggedInAnglerIdPromise }),
});
