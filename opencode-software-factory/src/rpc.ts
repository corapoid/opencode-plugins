import { Rpc } from "@opencode/plugin/rpc"

const output = { type: "object" } as const
const string = { type: "string" } as const
const empty = { type: "object", additionalProperties: false } as const
export const Factory = Rpc.define({
  id: "opencode-software-factory",
  events: { pilot: { schema: empty } },
  methods: {
    configure: {
      input: {
        ...empty,
        properties: {
          paths: { type: "array", items: string },
          label: string,
          maxFiles: { type: "integer" },
          copilot: { type: "string", enum: ["detect", "required"] },
        },
        required: ["paths", "label", "maxFiles", "copilot"],
      },
      output,
    },
    pilot: {
      input: {
        ...empty,
        properties: {
          action: { type: "string", enum: ["status", "supervised", "auto", "manual", "pause", "resume", "stop"] },
        },
        required: ["action"],
      },
      output,
    },
    catalog: { input: empty, output },
    library: { input: empty, output },
    read: { input: { ...empty, properties: { path: string }, required: ["path"] }, output },
    save: {
      input: {
        ...empty,
        properties: { path: string, version: string, body: string, model: string, steps: string },
        required: ["path", "version", "body"],
      },
      output,
    },
    start: { input: { ...empty, properties: { agent: string, text: string }, required: ["agent", "text"] }, output },
    board: { input: empty, output },
    ticket: { input: { ...empty, properties: { title: string, body: string }, required: ["title", "body"] }, output },
  },
})
