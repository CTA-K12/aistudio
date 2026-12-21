/** @jest-environment node */

jest.mock("postgres", () => jest.fn())
jest.mock("@/lib/logger", () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}))

import { databaseSslMode } from "@/lib/db/ssl-mode"

describe("databaseSslMode (DB_SSL)", () => {
  it("keeps upstream's TLS-without-verification default", () => {
    expect(databaseSslMode(undefined)).toBe("require")
    expect(databaseSslMode("true")).toBe("require")
  })

  it("turns TLS off only for an explicit false", () => {
    expect(databaseSslMode("false")).toBe(false)
  })

  it("verifies the server certificate with verify-full", () => {
    expect(databaseSslMode("verify-full")).toBe("verify-full")
  })
})
