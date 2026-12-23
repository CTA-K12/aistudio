import postgres from "postgres"
import { test, expect } from "./fixtures"
import { authenticateContext } from "./helpers/session-auth"

/**
 * Admin → AI Assistants: the table must redraw from fresh data without a page
 * reload. React Compiler once memoized the grid on TanStack's stable table
 * instance, so approving left the row on "Pending", and ticking a row
 * or searching changed nothing on screen.
 */
const SUFFIX = Date.now().toString(36)
const PENDING_NAME = `Approve E2E ${SUFFIX}`
const OTHER_NAME = `Other E2E ${SUFFIX}`

function createDatabase() {
  return postgres(
    process.env.E2E_DATABASE_URL ??
      "postgresql://postgres:postgres@localhost:5432/aistudio",
    { ssl: process.env.E2E_DB_SSL === "true" },
  )
}

test.describe("Admin assistants table (authenticated)", () => {
  test.describe.configure({ timeout: 120_000 })
  test.skip(
    process.env.PLAYWRIGHT_AUTH_ENABLED !== "true",
    "Requires the authenticated host dev server",
  )

  test("selection, search and approval show without a reload", async ({ page }) => {
    const database = createDatabase()
    try {
      await database`
        INSERT INTO assistant_architects (name, status, user_id)
        SELECT name, 'pending_approval'::tool_status, u.id
        FROM users u, unnest(${[PENDING_NAME, OTHER_NAME]}::text[]) AS name
        WHERE u.cognito_sub = 'e2e-test-user'
      `
      await authenticateContext(page.context())
      await page.goto("/admin/assistants")

      const row = page.getByRole("row").filter({ hasText: PENDING_NAME })
      const otherRow = page.getByRole("row").filter({ hasText: OTHER_NAME })
      await expect(row).toContainText("Pending", { timeout: 60_000 })
      await expect(otherRow).toBeVisible()

      const checkbox = row.getByRole("checkbox")
      await checkbox.click()
      await expect.soft(checkbox).toBeChecked()

      await page.getByPlaceholder("Search assistants...").fill(PENDING_NAME)
      await expect.soft(otherRow).toHaveCount(0)

      await row.getByRole("button").last().click()
      await page.getByRole("menuitem", { name: "Approve" }).click()
      await expect
        .poll(async () => {
          const [stored] = await database<{ status: string }[]>`
            SELECT status FROM assistant_architects WHERE name = ${PENDING_NAME}
          `
          return stored?.status
        })
        .toBe("approved")
      await expect(row).toContainText("Approved")
      await expect(row).not.toContainText("Pending")
    } finally {
      // Approval creates a capability and a navigation item for the assistant.
      const rows = await database<{ id: number }[]>`
        SELECT id FROM assistant_architects WHERE name IN (${PENDING_NAME}, ${OTHER_NAME})
      `
      for (const { id } of rows) {
        const link = `/tools/assistant-architect/${id}`
        await database`
          DELETE FROM navigation_item_roles WHERE navigation_item_id IN (
            SELECT id FROM navigation_items WHERE link = ${link})
        `
        await database`DELETE FROM navigation_items WHERE link = ${link}`
        await database`DELETE FROM capabilities WHERE prompt_chain_tool_id = ${id}`
        await database`DELETE FROM assistant_architects WHERE id = ${id}`
      }
      await database.end()
    }
  })
})
