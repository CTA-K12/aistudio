/** @jest-environment node */
/* eslint-disable no-var -- jest.mock factories are hoisted above let/const (SWC), so mocks they assign must be var */
var mockGetSetting: jest.Mock
jest.mock("@/lib/settings-manager", () => {
  mockGetSetting = jest.fn()
  return { getSetting: mockGetSetting }
})

import { capSimilarityThreshold } from "@/lib/repositories/similarity-threshold"

describe("similarity threshold cap (fork)", () => {
  it("caps a higher request at the configured value", async () => {
    mockGetSetting.mockResolvedValueOnce("0.3")
    await expect(capSimilarityThreshold(0.7)).resolves.toBe(0.3)
  })

  it("keeps a request below the cap", async () => {
    mockGetSetting.mockResolvedValueOnce("0.3")
    await expect(capSimilarityThreshold(0.2)).resolves.toBe(0.2)
  })

  it.each([null, "", "abc", "0", "1.5"])(
    "passes the request through when the setting is %p",
    async (value) => {
      mockGetSetting.mockResolvedValueOnce(value)
      await expect(capSimilarityThreshold(0.7)).resolves.toBe(0.7)
    },
  )
})
