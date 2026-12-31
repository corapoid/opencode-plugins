import { Rpc } from "@opencode/plugin/rpc"

const text = { type: "string" } as const
const input = (properties: Record<string, typeof text> = {}) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false }) as const
const output = { type: "object", properties: { instructions: text, repositories: { type: "array", items: { type: "object" } } }, required: ["instructions", "repositories"] } as const

/** Why it was refused. OpenCode keeps the message of any other error to itself. */
const errors = { refused: { type: "object" } } as const

/** All about the project of the folder a call is for. */
export const ProjectRpc = Rpc.define({
  id: "opencode-projects",
  methods: {
    get: { input: input(), output, errors },
    instruct: { input: input({ instructions: text }), output, errors },
    add: { input: input({ source: text }), output, errors },
    describe: { input: input({ name: text, description: text }), output, errors },
    remove: { input: input({ name: text }), output, errors },
    /** How to start a terminal of the window, in `folder`. */
    launch: { input: input({ folder: text }), output: { type: "object" }, errors },
    /** Keys and pasted texts for one, as a JSON list. */
    type: { input: input({ name: text, input: text }), output: { type: "object" }, errors },
    /** An empty folder for a session of no project. `used` is the one that has a session by now. */
    scratch: { input: input({ used: text }), output: { type: "object", properties: { folder: text }, required: ["folder"] } },
  },
  events: { updated: { schema: { type: "object" } } },
})
