import { sandbox } from './sandbox.mjs';

const tools = [
  { type: 'function', function: { name: 'shell', description: 'Run a shell command in the repository. Commands start in /repo. Use vitest run for tests.',
    parameters: { type: 'object', properties: { script: { type: 'string' } }, required: ['script'], additionalProperties: false } } },
  { type: 'function', function: { name: 'finish', description: 'Submit the current files as your solution.',
    parameters: { type: 'object', properties: {}, additionalProperties: false } } }
];
const instruction = `Resolve the issue below in the existing repository. Preserve unrelated behavior. You may inspect the repository and run tests. Change only production TypeScript files under src. Do not change tests or configuration. Call finish when done.`;

export function usageFor(usage, model) {
  const input = usage.prompt_tokens, output = usage.completion_tokens;
  const cached = usage.prompt_tokens_details?.cached_tokens ?? 0;
  const reasoning = usage.completion_tokens_details?.reasoning_tokens ?? 0;
  if (![input, output, cached, reasoning].every(n => Number.isInteger(n) && n >= 0) || cached > input || reasoning > output)
    throw new Error('Invalid or missing token counts');
  const cost = ((input - cached) * model.input + cached * model.cached + output * model.output) / 1e6;
  return { input, output, cached, reasoning, tokens: input + output, cost };
}

export async function attempt(snap, prompt, model, config, log) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error('Set OPENAI_API_KEY in the host environment');
  return sandbox(snap, async box => {
    const changes = box.capture();
    const messages = [{ role: 'user', content: `${instruction}\n\n${prompt}` }];
    const totals = { tokens: 0, cost: 0, input: 0, output: 0, cached: 0, reasoning: 0 };
    let stop = 'turn limit', calls = 0;
    const start = performance.now();
    log({ initial: messages[0] });
    for (let turn = 0; turn < config.turns; turn++) {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST', signal: AbortSignal.timeout(180000),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model: model.id, tool_choice: 'required', parallel_tool_calls: false,
          messages, tools, max_completion_tokens: config.maxOutput, reasoning_effort: model.effort })
      });
      if (!response.ok) throw new Error(`Model request failed: HTTP ${response.status}`);
      const reply = await response.json();
      const usage = usageFor(reply.usage, model);
      const { message } = reply.choices[0];
      log({ model: reply.model, fingerprint: reply.system_fingerprint, message, usage });
      for (const k of Object.keys(totals)) totals[k] += usage[k];
      if (totals.tokens > config.maxTokens) { stop = 'token limit'; break; }
      const call = message.tool_calls?.[0];
      if (!call) { stop = 'no tool call'; break; }
      if (call.function.name === 'finish') { stop = 'finished'; break; }
      let command;
      try { command = JSON.parse(call.function.arguments).script; } catch { /* Invalid call counts as a turn. */ }
      const content = typeof command === 'string' ? box.shell(command) : 'Expected a script string';
      const result = { role: 'tool', tool_call_id: call.id, content };
      log(result);
      messages.push(message, result);
      calls++;
    }
    return { ...totals, stop, calls, elapsedMs: Math.round(performance.now() - start), edits: changes() };
  });
}
