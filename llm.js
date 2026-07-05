// ============================================================
// llm.js — Local AI manager built on WebLLM (runs entirely in
// the browser via WebGPU, no cloud AI required).
//
// Loaded lazily from the WebLLM CDN ESM bundle so the rest of
// HiveApps boots instantly even before a model is chosen.
// ============================================================
import { bus, log } from './bus.js';

const WEBLLM_CDN = 'https://esm.run/@mlc-ai/web-llm';

export const AVAILABLE_MODELS = [
  { id: 'Llama-3.2-1B-Instruct-q4f32_1-MLC', label: 'Llama 3.2 1B (fastest, ~0.9GB)' },
  { id: 'Llama-3.2-3B-Instruct-q4f32_1-MLC', label: 'Llama 3.2 3B (balanced, ~2.2GB)' },
  { id: 'Qwen2.5-1.5B-Instruct-q4f32_1-MLC', label: 'Qwen2.5 1.5B (~1GB)' },
  { id: 'Qwen2.5-Coder-3B-Instruct-q4f32_1-MLC', label: 'Qwen2.5 Coder 3B — best for coding (~2.2GB)' },
  { id: 'Phi-3.5-mini-instruct-q4f32_1-MLC', label: 'Phi 3.5 Mini (~2.4GB)' },
  { id: 'gemma-2-2b-it-q4f32_1-MLC', label: 'Gemma 2 2B (~1.6GB)' },
];

class LLMManager {
  constructor() {
    this.engine = null;
    this.webllmModule = null;
    this.currentModelId = null;
    this.isLoading = false;
    this.isReady = false;
  }

  supportsWebGPU() {
    return !!navigator.gpu;
  }

  async ensureModuleLoaded() {
    if (this.webllmModule) return this.webllmModule;
    log.info('Loading WebLLM engine module…');
    this.webllmModule = await import(/* webpackIgnore: true */ WEBLLM_CDN);
    return this.webllmModule;
  }

  async loadModel(modelId, onProgress) {
    if (!this.supportsWebGPU()) {
      throw new Error('WebGPU is not available in this browser. HiveApps local AI requires Chrome/Edge 113+ with WebGPU enabled.');
    }
    this.isLoading = true;
    this.isReady = false;
    bus.emit('model:loading', { modelId });
    try {
      const webllm = await this.ensureModuleLoaded();
      const initProgressCallback = (report) => {
        onProgress?.(report);
        bus.emit('model:progress', report);
      };

      if (this.engine) {
        try { await this.engine.unload(); } catch { /* ignore */ }
      }

      this.engine = await webllm.CreateMLCEngine(modelId, { initProgressCallback });
      this.currentModelId = modelId;
      this.isReady = true;
      localStorage.setItem('hiveapps:lastModel', modelId);
      log.success(`Model "${modelId}" loaded and ready.`);
      bus.emit('model:ready', { modelId });
      return true;
    } catch (e) {
      log.error(`Failed to load model: ${e.message}`);
      bus.emit('model:error', { error: e.message });
      throw e;
    } finally {
      this.isLoading = false;
    }
  }

  /**
   * Stream a chat completion. `messages` is the OpenAI-style array.
   * onToken(delta) is called for every streamed chunk.
   */
  async *streamChat(messages, opts = {}) {
    if (!this.engine || !this.isReady) throw new Error('No model loaded yet.');
    const stream = await this.engine.chat.completions.create({
      messages,
      temperature: opts.temperature ?? 0.7,
      max_tokens: opts.maxTokens ?? 1024,
      stream: true,
    });
    for await (const chunk of stream) {
      const delta = chunk.choices?.[0]?.delta?.content || '';
      if (delta) yield delta;
    }
  }

  async interruptGenerate() {
    try { await this.engine?.interruptGenerate?.(); } catch { /* ignore */ }
  }
}

export const llmManager = new LLMManager();
