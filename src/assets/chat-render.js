// How chat messages are turned into HTML, shared by Catch Chat, Ask Gillbert and the admin
// Chat History page, so a reply looks the same everywhere it's shown. The escaping and
// sanitizing order lives here once: plain text is escaped before anything else touches it;
// Markdown (Ask Gillbert) is sanitized LAST, after the catch-number links are added.
//
// `back` is the query the catch-number links carry so the catch page's Back returns here,
// already encoded: 'from=catch-chat', 'from=ask-gillbert', 'from=chats&chat=<key>'.

if (typeof marked !== 'undefined') marked.use({ breaks: true });

function chatEscape(s) {
  return String(s ?? '').replace(/[&<>"']/g, m => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

// "Catch 26-146" becomes a link to that catch
function chatLinkCatchNumbers(html, back) {
  return html.replace(/\bCatch\s+\d{2,}-\d+\b/gi, match => {
    const href = `./catch-details.html?catchNumber=${encodeURIComponent(match)}&${back}`;
    return `<a class="chat-catch-link" href="${chatEscape(href)}">${match}</a>`;
  });
}

// Each chat points to the other by name: questions about the record book belong to Ask Gillbert,
// a fish to log belongs to Catch Chat, so the name in a reply becomes a link there
function chatLinkAskGillbert(html) {
  return html.replace(/\bAsk Gillbert\b/g, '<a class="chat-catch-link" href="./ask-gillbert.html">Ask Gillbert</a>');
}

function chatLinkCatchChat(html) {
  return html.replace(/\bCatch Chat\b/g, '<a class="chat-catch-link" href="./catch-chat.html">Catch Chat</a>');
}

// What an angler typed: plain text, line breaks kept
function renderChatPlainText(text, back) {
  return chatLinkCatchNumbers(chatEscape(text), back).replace(/\n/g, '<br>');
}

// Catch Chat's replies use a small subset of Markdown: **bold**, *italic*, newlines
function renderCatchChatReply(text, back) {
  return chatLinkAskGillbert(chatLinkCatchNumbers(
    chatEscape(text)
      .replace(/\*\*(.+?)\*\*/gs, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/gs, '<em>$1</em>'),
    back,
  )).replace(/\n/g, '<br>');
}

// Ask Gillbert's replies are Markdown (lists, tables). The link step is a plain regex over the
// HTML string and can mangle markup, so DOMPurify runs after it: the result is safe either way.
function renderAskReply(text, back) {
  return DOMPurify.sanitize(chatLinkCatchChat(chatLinkCatchNumbers(marked.parse(String(text ?? '')), back)));
}
