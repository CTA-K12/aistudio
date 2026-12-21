/**
 * @jest-environment node
 *
 * Identity-provider selection and the Google Workspace domain gate.
 */
import {
  allowedGoogleDomains,
  checkGoogleProfile,
  resolveAuthProvider,
} from "@/lib/auth/auth-provider"

describe("resolveAuthProvider", () => {
  it("defaults to cognito so upstream deployments are unchanged", () => {
    expect(resolveAuthProvider(undefined)).toBe("cognito")
    expect(resolveAuthProvider("")).toBe("cognito")
  })

  it("selects google case-insensitively", () => {
    expect(resolveAuthProvider("google")).toBe("google")
    expect(resolveAuthProvider(" Google ")).toBe("google")
  })

  it("treats unknown values as cognito", () => {
    expect(resolveAuthProvider("okta")).toBe("cognito")
  })
})

describe("allowedGoogleDomains", () => {
  it("splits, trims, lower-cases and drops blanks", () => {
    expect(allowedGoogleDomains(" Example.org, ,second.example.net ")).toEqual([
      "example.org",
      "second.example.net",
    ])
  })

  it("returns an empty list when unset", () => {
    expect(allowedGoogleDomains(undefined)).toEqual([])
  })
})

describe("checkGoogleProfile", () => {
  const domains = ["example.org"]
  const valid = { email: "teacher@example.org", email_verified: true, hd: "example.org" }

  it("allows a verified account on an allowed Workspace domain", () => {
    expect(checkGoogleProfile(valid, domains)).toEqual({ allowed: true })
  })

  it("matches domains case-insensitively", () => {
    expect(
      checkGoogleProfile({ ...valid, email: "Teacher@Example.ORG", hd: "EXAMPLE.org" }, domains)
    ).toEqual({ allowed: true })
  })

  it("fails closed when no domains are configured", () => {
    expect(checkGoogleProfile(valid, [])).toEqual({
      allowed: false,
      reason: "no_domains_configured",
    })
  })

  it("refuses an unverified email", () => {
    expect(checkGoogleProfile({ ...valid, email_verified: false }, domains)).toEqual({
      allowed: false,
      reason: "email_unverified",
    })
    expect(checkGoogleProfile({ ...valid, email_verified: "true" }, domains)).toEqual({
      allowed: false,
      reason: "email_unverified",
    })
  })

  it("refuses a consumer Google account (no hd claim)", () => {
    expect(
      checkGoogleProfile({ email: "someone@gmail.com", email_verified: true }, domains)
    ).toEqual({ allowed: false, reason: "domain_not_allowed" })
  })

  it("refuses another Workspace domain", () => {
    expect(
      checkGoogleProfile(
        { email: "a@other.example", email_verified: true, hd: "other.example" },
        domains
      )
    ).toEqual({ allowed: false, reason: "domain_not_allowed" })
  })

  it("refuses an allowed hd whose email is on another domain", () => {
    expect(
      checkGoogleProfile({ ...valid, email: "alias@other.example" }, domains)
    ).toEqual({ allowed: false, reason: "domain_not_allowed" })
  })
  describe("with two allowed domains and a students sub-domain", () => {
    const twoDomains = ["staff.example", "alliance.example"]
    const refused = { allowed: false, reason: "domain_not_allowed" }

    it("allows each allowed domain, including as a secondary domain of the other", () => {
      for (const profile of [
        { email: "a@staff.example", email_verified: true, hd: "staff.example" },
        { email: "b@alliance.example", email_verified: true, hd: "alliance.example" },
        // Secondary domain: Google reports the primary Workspace domain as hd.
        { email: "c@alliance.example", email_verified: true, hd: "staff.example" },
      ]) {
        expect(checkGoogleProfile(profile, twoDomains)).toEqual({ allowed: true })
      }
    })

    it("refuses a students sub-domain account, whatever hd says", () => {
      for (const hd of ["students.staff.example", "staff.example"]) {
        expect(
          checkGoogleProfile(
            { email: "123456@students.staff.example", email_verified: true, hd },
            twoDomains
          )
        ).toEqual(refused)
      }
    })

    it("matches whole domains only, never by suffix or prefix", () => {
      for (const domain of ["evilstaff.example", "staff.example.evil.test", "sub.alliance.example"]) {
        expect(
          checkGoogleProfile(
            { email: `x@${domain}`, email_verified: true, hd: domain },
            twoDomains
          )
        ).toEqual(refused)
      }
    })
  })
})
