/** A scripted model behind an OpenAI-compatible API. `script` picks the next action from the tools and messages it gets. */
export interface Turn {
  readonly model: string
  readonly tools: string[]
  readonly system: string
  /** Text of the newest user message. */
  readonly user: string
  /** Tool results after it. */
  readonly results: string[]
}
export type Action = { readonly text: string } | { readonly calls: { readonly name: string; readonly args: unknown }[] }

const flat = (content: any): string =>
  typeof content === "string" ? content : (content ?? []).map((part: any) => part.text ?? "").join("\n")

export function serveModel(script: (turn: Turn) => Action) {
  const turns: Turn[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 60,
    async fetch(request) {
      const body: any = await request.json().catch(() => ({}))
      const messages: any[] = body.messages ?? []
      const at = messages.findLastIndex((item) => item.role === "user")
      // Messages that arrive together are separate user messages.
      let from = at
      while (from > 0 && messages[from - 1].role === "user") from--
      const turn: Turn = {
        model: body.model,
        tools: (body.tools ?? []).map((tool: any) => tool.function.name),
        system: messages.filter((item) => item.role === "system").map((item) => flat(item.content)).join("\n"),
        user: messages.slice(from, at + 1).map((item) => flat(item.content)).join("\n"),
        results: messages.slice(at + 1).filter((item) => item.role === "tool").map((item) => flat(item.content)),
      }
      turns.push(turn)
      const action = script(turn)
      const delta = "text" in action
        ? { role: "assistant", content: action.text }
        : { role: "assistant", tool_calls: action.calls.map((call, index) => ({ index, id: `call_${turns.length}_${index}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.args) } })) }
      const chunk = (choice: object, usage?: object) =>
        `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "fake", choices: [choice], ...(usage ? { usage } : {}) })}\n\n`
      return new Response(
        chunk({ index: 0, delta, finish_reason: null }) +
          chunk({ index: 0, delta: {}, finish_reason: "text" in action ? "stop" : "tool_calls" }, { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }) +
          "data: [DONE]\n\n",
        { headers: { "content-type": "text/event-stream" } },
      )
    },
  })
  return { turns, url: `http://127.0.0.1:${server.port}/v1`, stop: () => server.stop(true) }
}
