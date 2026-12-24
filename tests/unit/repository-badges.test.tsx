import { fireEvent, render, screen } from "@testing-library/react"
import { RepositoryBadges } from "@/components/features/assistant-architect/repository-badges"

const mockList = jest.fn()
jest.mock("@/actions/repositories/repository.actions", () => ({
  getNexusAccessibleRepositoriesAction: () => mockList(),
}))

describe("RepositoryBadges", () => {
  beforeEach(() => mockList.mockReset())

  it("shows names, and the number for a repository the user can't read", async () => {
    mockList.mockResolvedValue({ isSuccess: true, data: [{ id: 2, name: "Testing" }] })
    render(<RepositoryBadges repositoryIds={[2, 9]} onRemove={jest.fn()} />)
    expect(await screen.findByText("Testing")).toBeInTheDocument()
    expect(screen.getByText("Repository 9")).toBeInTheDocument()
  })

  it("still removes a repository when the names fail to load", async () => {
    mockList.mockRejectedValue(new Error("offline"))
    const onRemove = jest.fn()
    render(<RepositoryBadges repositoryIds={[2]} onRemove={onRemove} />)
    fireEvent.click(await screen.findByRole("button", { name: "Remove Repository 2" }))
    expect(onRemove).toHaveBeenCalledWith(2)
  })
})
