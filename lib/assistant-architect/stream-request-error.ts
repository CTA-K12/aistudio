/**
 * The message to show when a run is refused before it streams.
 *
 * Fork (CTA): the server explains 4xx refusals in its JSON body, for example
 * when the personal-data check stops a run. Show that explanation. Server
 * faults and bodies that are not our JSON get the status only.
 */
export async function streamRequestErrorMessage(response: Response): Promise<string> {
  const fallback = `Stream request failed: ${response.status}`
  if (response.status < 400 || response.status >= 500) return fallback
  try {
    const body: unknown = await response.json()
    if (body !== null && typeof body === "object" && "error" in body) {
      const message = body.error
      if (typeof message === "string" && message.trim()) return message
    }
  } catch {
    // Not JSON, such as a proxy's HTML error page.
  }
  return fallback
}

/**
 * Why the run behind this chat message failed, or null if it did not fail.
 * assistant-ui records a failure in the message's status, not on the message.
 */
export function failedRunMessage(
  message: { status?: { type: string; reason?: string; error?: unknown } } | undefined,
): string | null {
  const status = message?.status
  if (status?.type !== "incomplete" || status.reason !== "error") return null
  return typeof status.error === "string" && status.error.trim()
    ? status.error
    : "Execution failed"
}
