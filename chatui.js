// ============================================================
// chatui.js — renders the chat message list: markdown parsing,
// syntax-highlighted code blocks, streaming cursor, tool-call
// chips, and conversation selector.
// ============================================================
import { chatManager } from './chat.js';
import { llmManager } from './llm.js';
import { bus, log } from './bus.js';

function renderMarkdown(text) {
  try {
    const html = marked.parse(text, { breaks: true });
    return html;
  } catch {
    return text.replace(/</g, '&lt;');
  }
}

function highlightAll(container) {
  container.querySelectorAll('pre code').forEach(block => {
    try { hljs.highlightElement(block); } catch { /* ignore */ }
  });
}

/** Strip raw tool-call syntax from the *displayed* markdown, replace with a friendly chip placeholder handled separately. */
function stripToolSyntaxForDisplay(text) {
  return text.replace(/%([a-z0-9-]+?)-((?:\([\s\S]*?\)\|?)+)%/gi, (m, name) => `\n\n_→ calling tool: \`${name}\`_\n\n`)
             .replace(/%(run-project|preview-project)%/gi, (m, name) => `\n\n_→ calling tool: \`${name}\`_\n\n`);
}

export class ChatUI {
  constructor(messagesEl, convoSelectEl) {
    this.messagesEl = messagesEl;
    this.convoSelectEl = convoSelectEl;
    bus.on('conversation:switched', () => this.renderMessages());
    bus.on('conversations:changed', () => this.renderConversationSelector());
  }

  renderConversationSelector() {
    this.convoSelectEl.innerHTML = '';
    chatManager.conversations.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = c.title;
      if (c.id === chatManager.currentConversationId) opt.selected = true;
      this.convoSelectEl.appendChild(opt);
    });
  }

  renderMessages() {
    const convo = chatManager.getCurrent();
    this.messagesEl.innerHTML = '';
    if (!convo || convo.messages.length === 0) {
      this.messagesEl.innerHTML = `<div class="msg system"><div class="msg-bubble">👋 Load a model above, then ask the Hive AI to build something — e.g. "Create a simple to-do list app".</div></div>`;
      return;
    }
    convo.messages.forEach(m => this.appendMessageEl(m));
    this.scrollToBottom();
    this.renderConversationSelector();
  }

  appendMessageEl(m) {
    if (m.role === 'tool') return this.appendToolResult(m);
    const div = document.createElement('div');
    div.className = `msg ${m.role}`;
    div.dataset.msgId = m.id;
    const label = m.role === 'user' ? 'You' : m.role === 'assistant' ? 'Hive AI' : 'System';
    div.innerHTML = `<div class="msg-role">${label}</div><div class="msg-bubble">${renderMarkdown(stripToolSyntaxForDisplay(m.content))}</div>`;
    this.messagesEl.appendChild(div);
    highlightAll(div);
    return div;
  }

  appendToolResult(m) {
    const div = document.createElement('div');
    div.className = 'msg tool';
    div.innerHTML = `<div class="msg-role">Tool result</div><div class="msg-bubble">${m.content.replace(/</g, '&lt;')}</div>`;
    this.messagesEl.appendChild(div);
    return div;
  }

  scrollToBottom() {
    this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
  }

  async send(text) {
    if (!text.trim()) return;
    if (!llmManager.isReady) {
      log.warn('No model loaded yet — load a model from the toolbar first.');
      this.appendSystemNotice('⚠️ Please load a local AI model first (top toolbar → Load Model).');
      return;
    }

    // render user message immediately
    const userDiv = document.createElement('div');
    userDiv.className = 'msg user';
    userDiv.innerHTML = `<div class="msg-role">You</div><div class="msg-bubble">${renderMarkdown(text)}</div>`;
    this.messagesEl.appendChild(userDiv);
    this.scrollToBottom();

    let assistantDiv = null;
    let bubbleEl = null;

    await chatManager.sendMessage(text, {
      onAssistantStart: (msg) => {
        assistantDiv = document.createElement('div');
        assistantDiv.className = 'msg assistant streaming';
        assistantDiv.innerHTML = `<div class="msg-role">Hive AI</div><div class="msg-bubble"></div>`;
        bubbleEl = assistantDiv.querySelector('.msg-bubble');
        this.messagesEl.appendChild(assistantDiv);
        this.scrollToBottom();
      },
      onToken: (delta, full) => {
        if (bubbleEl) {
          bubbleEl.innerHTML = renderMarkdown(stripToolSyntaxForDisplay(full));
          this.scrollToBottom();
        }
      },
      onAssistantDone: () => {
        assistantDiv?.classList.remove('streaming');
        if (assistantDiv) highlightAll(assistantDiv);
      },
      onToolCall: (call) => {
        const chip = document.createElement('div');
        chip.className = 'tool-call-chip running';
        chip.textContent = `⚙ ${call.id}`;
        this.messagesEl.appendChild(chip);
        this.scrollToBottom();
        this._lastChip = chip;
      },
      onToolResult: (call, result) => {
        if (this._lastChip) {
          this._lastChip.classList.remove('running');
          this._lastChip.classList.add(result.ok ? 'done' : 'error');
        }
      },
      onError: (e) => {
        this.appendSystemNotice(`⚠️ ${e.message}`);
      },
      onFinally: () => {
        this.scrollToBottom();
      }
    });
  }

  appendSystemNotice(text) {
    const div = document.createElement('div');
    div.className = 'msg system';
    div.innerHTML = `<div class="msg-bubble">${text}</div>`;
    this.messagesEl.appendChild(div);
    this.scrollToBottom();
  }
}
