import { Rpc } from "@opencode/plugin/rpc"

const text = { type: "string" } as const
const flag = { type: "boolean" } as const
const input = (properties: Record<string, object> = {}) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false }) as any
const output = { type: "object" } as const
/** Why it was refused. OpenCode keeps the message of any other error to itself. */
const errors = { refused: { type: "object" } } as const

export const PluginsRpc = Rpc.define({
  id: "opencode-plugins",
  methods: {
    list: { input: input(), output, errors },
    look: { input: input({ source: text }), output, errors },
    install: { input: input({ token: text, skills: { type: "array", items: text } }), output, errors },
    check: { input: input({ force: flag }), output, errors },
    update: { input: input({ target: text }), output, errors },
    cancel: { input: input({ token: text }), output, errors },
    remove: { input: input({ kind: text, id: text, target: text }), output, errors },
    toggle: { input: input({ kind: text, id: text, target: text, on: flag }), output, errors },
  },
  events: {},
} as any)
