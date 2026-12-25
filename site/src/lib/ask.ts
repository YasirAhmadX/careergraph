import type { Answer } from "./types";

const API = import.meta.env.PUBLIC_API_URL;
export const live = Boolean(API);

/** What an agent is doing right now. */
export interface Step {
  agent: "guard" | "graph" | "writer";
  note: string;
}

/** Ask the agents. Steps arrive while they work. Undefined means they could not answer. */
export async function askAgents(question: string, earlier: string, onStep: (step: Step) => void, signal: AbortSignal): Promise<Answer | undefined> {
  if (!API) return undefined;
  try {
    const reply = await fetch(`${API}/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, earlier }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
    });
    if (!reply.ok || !reply.body) return undefined;
    const lines = reply.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = "";
    for (;;) {
      const { value, done } = await lines.read();
      rest += value ?? "";
      const parts = rest.split("\n");
      rest = parts.pop() ?? "";
      for (const part of parts) {
        const item = JSON.parse(part) as Step | { answer: Answer } | { error: string };
        if ("answer" in item) return item.answer;
        if ("error" in item) return undefined;
        onStep(item);
      }
      if (done) return undefined;
    }
  } catch {
    return undefined;
  }
}
