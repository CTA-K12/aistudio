/** @jest-environment node */

const mockRetrieve = jest.fn();
const mockAccessible = jest.fn();
const mockContentReadV2Active = jest.fn((_config: unknown) => true);
const mockKeywordSearch = jest.fn();

jest.mock("ai", () => ({ tool: (definition: unknown) => definition }));
jest.mock("@/lib/repositories/retrieval-v2/service", () => ({
  retrieveRepositoryContent: (...args: unknown[]) => mockRetrieve(...args),
}));
jest.mock("@/lib/repositories/content-platform/config", () => ({
  getContentPlatformConfig: jest.fn(async () => ({
    enabled: true,
    readV2Enabled: true,
  })),
  isContentReadV2Active: (config: unknown) =>
    mockContentReadV2Active(config),
}));
jest.mock("@/lib/repositories/search-service", () => ({
  vectorSearch: jest.fn(),
  keywordSearch: (...args: unknown[]) => mockKeywordSearch(...args),
  hybridSearch: jest.fn(),
}));
jest.mock("@/lib/db/drizzle", () => ({
  getAccessibleRepositoriesByCognitoSub: (...args: unknown[]) =>
    mockAccessible(...args),
}));
jest.mock("@/lib/logger", () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  }),
}));

const mockSafetyEnabled = jest.fn(async () => false);
const mockProcessInput = jest.fn();
jest.mock("@/lib/safety", () => ({
  getContentSafetyService: () => ({
    isEnabled: () => mockSafetyEnabled(),
    processInput: (...args: unknown[]) => mockProcessInput(...args),
  }),
}));

import { createKeywordSearchTool } from "@/lib/tools/repository-tools";

interface ExecutableTool {
  execute(input: { query: string; limit?: number }): Promise<unknown>;
}

describe("repository assistant tools use retrieval v2", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockContentReadV2Active.mockReturnValue(true);
    mockAccessible.mockResolvedValue([{ id: 4, isAccessible: true }]);
    mockRetrieve.mockResolvedValue({
      results: [
        {
          chunkId: 30,
          content: "Emergency procedure",
          itemName: "Handbook",
          similarity: 0.8,
          chunkIndex: 2,
          citations: [
            { chunkId: 29, itemVersionId: "version", label: "Page 2" },
            { chunkId: 30, itemVersionId: "version", label: "Page 3" },
          ],
          context: [
            {
              chunkId: 29,
              content: "Neighbor context",
              citation: {
                chunkId: 29,
                itemVersionId: "version",
                label: "Page 2",
              },
            },
            {
              chunkId: 30,
              content: "Budgeted emergency procedure",
              citation: {
                chunkId: 30,
                itemVersionId: "version",
                label: "Page 3",
              },
            },
          ],
        },
      ],
    });
  });

  it("revalidates executing-user access and returns versioned citations", async () => {
    const searchTool = createKeywordSearchTool({
      repositoryIds: [4, 5],
      userCognitoSub: "executing-user",
      assistantOwnerSub: "different-owner",
    }) as ExecutableTool;
    const result = await searchTool.execute({ query: "emergency", limit: 3 });

    expect(mockAccessible).toHaveBeenCalledWith([4, 5], "executing-user");
    expect(mockRetrieve).toHaveBeenCalledWith({
      query: "emergency",
      repositoryIds: [4],
      userCognitoSub: "executing-user",
      mode: "keyword",
      limit: 3,
    });
    expect(result).toMatchObject({
      success: true,
      results: [
        {
          content: "Budgeted emergency procedure",
          citation: {
            chunkId: 30,
            itemVersionId: "version",
            label: "Page 3",
          },
          context: [{ chunkId: 29, content: "Neighbor context" }],
        },
      ],
    });
  });

  it("does not invoke retrieval when no requested repository is accessible", async () => {
    mockAccessible.mockResolvedValue([{ id: 4, isAccessible: false }]);
    const searchTool = createKeywordSearchTool({
      repositoryIds: [4],
      userCognitoSub: "executing-user",
    }) as ExecutableTool;

    await expect(searchTool.execute({ query: "private" })).resolves.toMatchObject({
      success: false,
      error: "No access to specified repositories",
    });
    expect(mockRetrieve).not.toHaveBeenCalled();
  });

  it("uses the legacy search path when retrieval v2 is disabled", async () => {
    mockContentReadV2Active.mockReturnValue(false);
    mockKeywordSearch.mockResolvedValue([
      {
        content: "Legacy emergency procedure",
        itemName: "Handbook",
        similarity: 0.75,
        chunkIndex: 4,
      },
    ]);
    const searchTool = createKeywordSearchTool({
      repositoryIds: [4],
      userCognitoSub: "executing-user",
      assistantOwnerSub: "different-owner",
    }) as ExecutableTool;

    await expect(
      searchTool.execute({ query: "emergency", limit: 3 })
    ).resolves.toMatchObject({
      success: true,
      results: [{ content: "Legacy emergency procedure" }],
    });
    expect(mockKeywordSearch).toHaveBeenCalledWith("emergency", {
      repositoryId: 4,
      limit: 3,
    });
    expect(mockRetrieve).not.toHaveBeenCalled();
    expect(mockAccessible).toHaveBeenCalledWith([4], "executing-user");
  });

  describe("safety check on results", () => {
    const hit = (content: string) => ({ content, itemName: "Roster", similarity: 0.7, chunkIndex: 1 });
    const search = () =>
      (
        createKeywordSearchTool({
          repositoryIds: [4],
          userCognitoSub: "executing-user",
        }) as ExecutableTool
      ).execute({ query: "roster" });

    beforeEach(() => {
      mockSafetyEnabled.mockResolvedValue(true);
      mockContentReadV2Active.mockReturnValue(false);
      mockKeywordSearch.mockResolvedValue([hit("SSN 123-45-6789"), hit("Office hours")]);
    });
    afterEach(() => mockSafetyEnabled.mockResolvedValue(false));

    it("withholds a blocked passage and returns the rest", async () => {
      // Checked in order: the SSN passage, then the clean one.
      mockProcessInput
        .mockResolvedValueOnce({ allowed: false })
        .mockResolvedValueOnce({ allowed: true });
      const result = await search();
      expect(result).toMatchObject({
        success: true,
        results: [
          { content: expect.stringContaining("Withheld"), context: [] },
          { content: "Office hours" },
        ],
      });
      expect(JSON.stringify(result)).not.toContain("123-45-6789");
      expect(mockProcessInput).toHaveBeenCalledWith("Office hours", "executing-user", {
        documentTexts: ["Office hours"],
      });
    });

    it("withholds a passage when the check fails", async () => {
      mockProcessInput.mockRejectedValue(new Error("down"));
      expect(JSON.stringify(await search())).not.toContain("Office hours");
    });
  });
});
