/** @jest-environment node */

import { psdDataEnabled, withoutDisabledPsdData } from "../psd-data-availability"
import type { NexusClassifierDecision } from "../types"

const psdDecision: NexusClassifierDecision = {
  intent: "psd-data",
  tier: "medium",
  confidence: 0.95,
  reasonCodes: ["psd_data_keyword"],
  source: "deterministic",
}

describe("NEXUS_PSD_DATA_ENABLED", () => {
  it("keeps upstream's behavior unless explicitly false", () => {
    expect(psdDataEnabled(undefined)).toBe(true)
    expect(psdDataEnabled("")).toBe(true)
    expect(psdDataEnabled("true")).toBe(true)
    expect(psdDataEnabled(" FALSE ")).toBe(false)
  })

  it("re-routes a psd-data decision to general chat when disabled", () => {
    expect(withoutDisabledPsdData(psdDecision, false)).toEqual({
      ...psdDecision,
      intent: "general",
      reasonCodes: ["psd_data_keyword", "psd_data_disabled"],
    })
  })

  it("leaves psd-data alone when enabled, and other intents alone either way", () => {
    expect(withoutDisabledPsdData(psdDecision, true)).toBe(psdDecision)
    const general = { ...psdDecision, intent: "general" as const }
    expect(withoutDisabledPsdData(general, false)).toBe(general)
  })
})
