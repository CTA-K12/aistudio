import {
  failedRunMessage,
  streamRequestErrorMessage,
} from "@/lib/assistant-architect/stream-request-error"

function response(status: number, json: () => Promise<unknown>): Response {
  return { status, json } as unknown as Response
}

describe("streamRequestErrorMessage", () => {
  it("shows the server's explanation for a refused run", async () => {
    const message = "Not sent: this looks like it contains several email addresses."
    await expect(
      streamRequestErrorMessage(
        response(400, async () => ({ error: message, code: "CONTENT_BLOCKED" })),
      ),
    ).resolves.toBe(message)
  })

  it.each([
    ["a body that is not JSON", 400, async () => { throw new SyntaxError("Unexpected token <") }],
    ["a body without an error text", 403, async () => ({ error: { nested: true } })],
    ["an empty error text", 400, async () => ({ error: " " })],
    ["a server fault", 500, async () => ({ error: "internal detail" })],
  ])("falls back to the status for %s", async (_name, status, json) => {
    await expect(streamRequestErrorMessage(response(status, json))).resolves.toBe(
      `Stream request failed: ${status}`,
    )
  })
})

describe("failedRunMessage", () => {
  it("returns the reason a run failed", () => {
    expect(
      failedRunMessage({ status: { type: "incomplete", reason: "error", error: "Not sent" } }),
    ).toBe("Not sent")
  })

  it("has a message even when the reason is missing", () => {
    expect(failedRunMessage({ status: { type: "incomplete", reason: "error" } })).toBe(
      "Execution failed",
    )
  })

  it.each([
    ["finished", { status: { type: "complete", reason: "stop" } }],
    ["cancelled", { status: { type: "incomplete", reason: "cancelled" } }],
    ["missing", undefined],
  ])("is null for a %s run", (_name, message) => {
    expect(failedRunMessage(message)).toBeNull()
  })
})
