// ============================================================
// chat.js — Conversation manager: persistence, streaming loop,
// and the AI Tool System integration (parses tool calls out of
// model output, executes them, feeds results back to the model).
// ============================================================
import { db, uid } from './db.js';
import { bus, log } from './bus.js';
import { llmManager } from './llm.js';
import { extractToolCalls, extractNoArgToolCalls, executeToolCall, buildToolSystemPrompt } from './tools.js';

const DEFAULT_SYSTEM_PROMPT = `You are the Hive AI, a friendly, concise coding assistant built into HiveApps.
Help the user build websites, games, utilities, and app prototypes using HTML, CSS and JavaScript.
Prefer small, working increments. Explain briefly, then act using tools when appropriate.`;

export class ChatManager {
  constructor() {
    this.conversations = [];
    this.currentConversationId = null;
    this.generating = false;
  }

  async init() {
    this.conversations = await db.getAll('conversations');
    if (this.conversations.length === 0) {
      await this.newConversation();
    } else {
      this.currentConversationId = this.conversations[this.conversations.length - 1].id;
    }
  }

  getSystemPrompt() {
    return localStorage.getItem('hiveapps:systemPrompt') || DEFAULT_SYSTEM_PROMPT;
  }
  setSystemPrompt(prompt) {
    localStorage.setItem('hiveapps:systemPrompt', prompt);
  }

  getCurrent() {
    return this.conversations.find(c => c.id === this.currentConversationId);
  }

  async newConversation(title = 'New conversation') {
    const convo = { id: uid('conv'), title, messages: [], createdAt: Date.now() };
    await db.put('conversations', convo);
    this.conversations.push(convo);
    this.currentConversationId = convo.id;
    bus.emit('conversations:changed');
    bus.emit('conversation:switched', convo);
    return convo;
  }

  async switchConversation(id) {
    this.currentConversationId = id;
    bus.emit('conversation:switched', this.getCurrent());
  }

  async deleteConversation(id) {
    await db.delete('conversations', id);
    this.conversations = this.conversations.filter(c => c.id !== id);
    if (this.currentConversationId === id) {
      if (this.conversations.length) this.currentConversationId = this.conversations[0].id;
      else await this.newConversation();
    }
    bus.emit('conversations:changed');
    bus.emit('conversation:switched', this.getCurrent());
  }

  async clearCurrent() {
    const convo = this.getCurrent();
    if (!convo) return;
    convo.messages = [];
    await db.put('conversations', convo);
    bus.emit('conversation:switched', convo);
  }

  async persist() {
    const convo = this.getCurrent();
    if (convo) await db.put('conversations', convo);
  }

  /** Build the full message list sent to the model, including the tool-teaching system prompt. */
  buildModelMessages(convo) {
    const sys = `${this.getSystemPrompt()}\n\n${buildToolSystemPrompt()}`;
    return [{ role: 'system', content: sys }, ...convo.messages.map(m => ({ role: m.role === 'tool' ? 'user' : m.role, content: m.content }))];
  }

  /**
   * Send a user message, stream the assistant's reply, transparently
   * execute any tool calls the model emits, and loop until the model
   * stops calling tools (max N iterations as a safety valve).
   */
  async sendMessage(userText, callbacks = {}) {
    const convo = this.getCurrent();
    if (!convo) return;
    if (this.generating) return;
    this.generating = true;

    convo.messages.push({ id: uid('msg'), role: 'user', content: userText, ts: Date.now() });
    if (convo.title === 'New conversation') {
      convo.title = userText.slice(0, 40) || 'New conversation';
    }
    await this.persist();
    callbacks.onUserMessage?.();

    const MAX_TOOL_ITERATIONS = 6;
    let iterations = 0;

    try {
      while (iterations < MAX_TOOL_ITERATIONS) {
        iterations++;
        const modelMessages = this.buildModelMessages(convo);
        const assistantMsg = { id: uid('msg'), role: 'assistant', content: '', ts: Date.now() };
        convo.messages.push(assistantMsg);
        callbacks.onAssistantStart?.(assistantMsg);

        let fullText = '';
        for await (const delta of llmManager.streamChat(modelMessages, {
          temperature: parseFloat(localStorage.getItem('hiveapps:temperature') || '0.7'),
          maxTokens: parseInt(localStorage.getItem('hiveapps:maxTokens') || '1024', 10),
        })) {
          fullText += delta;
          assistantMsg.content = fullText;
          callbacks.onToken?.(delta, fullText);
          // Stop early once a tool call looks complete, so we don't keep
          // generating past it (models sometimes hallucinate multiple calls).
          if (/%[a-z0-9-]+-(?:\([\s\S]*?\)\|?)+%/i.test(fullText) || /%(run-project|preview-project)%/i.test(fullText)) {
            const lastPercent = fullText.lastIndexOf('%');
            if (fullText.slice(lastPercent).length >= 1 && fullText.endsWith('%')) break;
          }
        }
        assistantMsg.content = fullText;
        await this.persist();
        callbacks.onAssistantDone?.(assistantMsg);

        const toolCalls = [...extractToolCalls(fullText), ...extractNoArgToolCalls(fullText)]
          .sort((a, b) => a.index - b.index);

        if (toolCalls.length === 0) break; // model is done, plain answer

        // Execute the first tool call found (keeps the loop simple & predictable)
        const call = toolCalls[0];
        callbacks.onToolCall?.(call);
        const result = await executeToolCall(call);
        callbacks.onToolResult?.(call, result);

        const toolMsg = {
          id: uid('msg'),
          role: 'tool',
          content: `[Tool result for ${call.id}]\n${result.result}`,
          ts: Date.now(),
        };
        convo.messages.push(toolMsg);
        await this.persist();
        // loop continues, model gets the tool result as context
      }
    } catch (e) {
      log.error(`Chat generation error: ${e.message}`);
      callbacks.onError?.(e);
    } finally {
      this.generating = false;
      callbacks.onFinally?.();
    }
  }
}

export const chatManager = new ChatManager();
