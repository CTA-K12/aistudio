"use client"

// Fork (MESD): on/off switches for the two input checks that run before a
// message leaves for an AI vendor. See lib/safety/safety-toggles.ts.

import { useState } from "react"
import { Loader2 } from "lucide-react"
import type { CreateSettingInput, Setting } from "@/actions/db/settings-actions"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Switch } from "@/components/ui/switch"
import {
  SAFETY_SETTINGS_CATEGORY,
  SAFETY_TOGGLE_KEYS,
  type SafetyToggles,
} from "@/lib/safety/safety-toggle-keys"

const CHECKS: ReadonlyArray<{
  toggle: keyof SafetyToggles
  label: string
  description: string
}> = [
  {
    toggle: "piiGate",
    label: "Personal-identifier check",
    description:
      "Runs on our server before anything is sent. Stops Social Security numbers, " +
      "Oregon student IDs (SSID), labeled dates of birth, and lists of two or more " +
      "email addresses or phone numbers. Documents may contain lists of email " +
      "addresses and phone numbers; the other rules apply to them too.",
  },
  {
    toggle: "moderation",
    label: "OpenAI moderation",
    description:
      "Sends the message to OpenAI's free moderation check after the identifier " +
      "check passes. Blocks sexual content involving minors, self-harm instructions " +
      "and violent wrongdoing; other flags are only logged. Adds about a second per message.",
  },
]

export const CONTENT_SAFETY_SETTING_KEYS: readonly string[] = Object.values(SAFETY_TOGGLE_KEYS)

export function ContentSafetyCard({
  settings,
  defaults,
  onSave,
}: {
  settings: Setting[]
  /** Effective values when no setting row exists yet (from the env vars). */
  defaults: SafetyToggles
  onSave: (input: CreateSettingInput) => Promise<void>
}) {
  const [pendingKey, setPendingKey] = useState<string | null>(null)
  const settingsByKey = new Map(settings.map(setting => [setting.key, setting]))

  async function update(key: string, label: string, enabled: boolean) {
    setPendingKey(key)
    try {
      await onSave({
        key,
        value: String(enabled),
        description: `${label}: "true" to run it on every message (Admin → Settings → Content safety).`,
        category: SAFETY_SETTINGS_CATEGORY,
        isSecret: false,
      })
    } catch {
      // onSave already showed the error toast; the switch keeps its old state.
    } finally {
      setPendingKey(null)
    }
  }

  return (
    <Card data-testid="content-safety-card">
      <CardHeader>
        <CardTitle>Content safety</CardTitle>
        <CardDescription>
          Checks every message before it reaches an AI vendor. A stopped message is not
          sent or saved, and the person sees why. Changes apply within a few seconds on
          this server and up to five minutes on others.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="divide-y rounded-md border">
          {CHECKS.map(({ toggle, label, description }) => {
            const key = SAFETY_TOGGLE_KEYS[toggle]
            const row = settingsByKey.get(key)
            const checked = row ? row.value === "true" : defaults[toggle]
            const switchId = `content-safety-${toggle}`
            return (
              <div key={key} className="flex items-center justify-between gap-4 px-4 py-3">
                <div className="space-y-1">
                  <label htmlFor={switchId} className="font-medium">
                    {label}
                  </label>
                  <p className="text-sm text-muted-foreground">{description}</p>
                  <p className="text-xs text-muted-foreground">
                    {key}
                    {row ? "" : " · default from environment"}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {pendingKey === key ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  <Switch
                    id={switchId}
                    checked={checked}
                    disabled={pendingKey !== null}
                    onCheckedChange={enabled => void update(key, label, enabled)}
                  />
                </div>
              </div>
            )
          })}
        </div>
      </CardContent>
    </Card>
  )
}
