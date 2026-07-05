// ============================================================
// plugins/example-plugin.js
//
// HiveApps tools are plugin-style: any module can import
// `registerTool` from ../tools.js and add new AI-callable
// capabilities without touching the core parser or chat loop.
//
// This example adds a harmless "%current-time%"-style tool
// (implemented as a zero-arg-friendly variant of a normal tool)
// to show the pattern. Delete or expand this file freely —
// it's intentionally isolated from core logic.
// ============================================================
import { registerTool } from '../tools.js';

registerTool({
  id: 'current-time',
  label: 'Current Time',
  description: 'Returns the current local date/time. Usage: %current-time-()%',
  async run() {
    return { ok: true, result: new Date().toString() };
  }
});

// To add more tools, follow this shape:
//
// registerTool({
//   id: 'my-tool-id',
//   label: 'Human readable label',
//   description: 'Shown to the AI in its system prompt.',
//   async run(args) {
//     // args is an array of strings parsed from %my-tool-id-(a)|(b)%
//     return { ok: true, result: 'whatever text you want to feed back to the AI' };
//   }
// });
