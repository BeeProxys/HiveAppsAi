# 🐝 HiveApps — AI App Builder

HiveApps is a browser-based, AI-powered app builder. It runs local AI models
entirely client-side using [WebLLM](https://github.com/mlc-ai/web-llm) (WebGPU),
so no cloud AI, API key, or server is required for the core experience.

## Running it

HiveApps is a static site — no build step. Because it uses ES modules, you
need to serve it over HTTP (not `file://`). From this folder:

```bash
python3 -m http.server 8080
# then open http://localhost:8080
```

**Requirements:** a browser with WebGPU support (recent Chrome or Edge).
The first time you load a model, it downloads a few hundred MB–GB of weights,
which are then cached by the browser for instant reuse.

## Using it

1. Pick a model from the top toolbar and click **Load Model**. Progress is
   shown in a modal; larger models take longer but are more capable.
2. Once the status pill says **Ready**, type into the AI Chat panel on the
   right — e.g. *"Build me a pomodoro timer app"*.
3. The AI can directly act on your project using built-in tool commands
   (see `js/tools.js`), such as creating files, editing files, searching the
   web, downloading assets, and refreshing the live preview.
4. Use the **Preview** button (or the Terminal's Preview tab) to see your
   app running live, in desktop/tablet/mobile frames.
5. Export your project as a ZIP any time, or import an existing ZIP to
   continue working on it.

## Architecture

```
index.html            shell markup
css/style.css          Hive dark theme (black/charcoal + gold accents)
js/
  bus.js               tiny pub/sub event bus + logger (feeds Terminal → Logs)
  db.js                IndexedDB wrapper (projects, files, conversations)
  projects.js          Project + virtual file system manager
  llm.js               WebLLM loading/streaming manager
  tools.js             AI Tool System — plugin-style tool registry & parser
  chat.js              Conversation manager + tool-call execution loop
  editor.js            Monaco editor wrapper (tabs, autosave, model sync)
  preview.js           Live preview renderer (assembles HTML/CSS/JS, console shim)
  explorer.js          File tree UI (create/rename/delete/drag-drop)
  chatui.js            Chat message rendering (markdown, code highlighting, streaming)
  modals.js            Generic modal/prompt helpers
  zip.js               ZIP export/import
  main.js              Boots everything, wires DOM events to managers
  plugins/
    example-plugin.js  Sample plugin showing how to register new AI tools
```

### Adding a new AI tool

Any module can extend the tool system without touching core files:

```js
import { registerTool } from '../tools.js';

registerTool({
  id: 'my-tool-id',
  label: 'My Tool',
  description: 'Shown to the AI so it knows when to use it.',
  async run(args) {
    // args = parsed strings from %my-tool-id-(a)|(b)%
    return { ok: true, result: 'text fed back to the model' };
  }
});
```

Import your plugin file from `js/main.js` (see the `example-plugin.js` import)
and the AI will automatically be taught about it via the system prompt.

### Tool call syntax

The AI is taught to emit commands like:

```
%create-file-(/index.html)|(<html>...</html>)%
%search-(best CSS grid tutorial)%
%preview-project%
```

`tools.js` parses these out of streamed model output, executes the matching
tool, and returns the result to the model as a new context message so it can
continue reasoning — all without the model ever touching the network itself.

## Notes & limitations

- This is a foundation, not a finished product: web search uses DuckDuckGo's
  free instant-answer API (limited results) and `read-url` may hit CORS walls
  depending on the target site — both fail gracefully and report back to the AI.
- Binary assets (images, fonts) are stored as base64 data URLs in the virtual
  file system for simplicity.
- Small local models are fast but less capable than large cloud models —
  bigger/coder-tuned models (e.g. Qwen2.5-Coder-3B) give better code output
  at the cost of load time and memory.
