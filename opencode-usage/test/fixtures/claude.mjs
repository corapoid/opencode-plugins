#!/usr/bin/env node
// Claude Code, as far as its limits go.
import { createInterface } from "node:readline"
const week = { utilization: 1, utilization_precise: 0.6, resets_at: new Date(Date.now() + 3 * 86400e3).toISOString() }
for await (const line of createInterface({ input: process.stdin })) {
  const { request_id, request } = JSON.parse(line)
  if (process.env.CLAUDE_CONFIG_DIR?.endsWith("/mute")) continue
  const usage = {
    subscription_type: "team",
    rate_limits_available: true,
    rate_limits: {
      five_hour: { utilization: 42, utilization_precise: 41.8, resets_at: new Date(Date.now() + 2 * 3600e3).toISOString() },
      seven_day: week,
      seven_day_opus: null,
      extra_usage: { is_enabled: false, used_credits: null, utilization: null },
      limits: [{ kind: "session", percent: 42 }, { kind: "weekly_scoped", percent: 78, resets_at: week.resets_at, scope: { model: { display_name: "Fable" } } }],
    },
  }
  console.log("not json")
  console.log(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id, response: request.subtype === "get_usage" ? usage : {} } }))
}
