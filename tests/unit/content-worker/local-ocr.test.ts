/** @jest-environment node */
/* eslint-disable no-var -- jest.mock factories are hoisted above let/const (SWC) */
var mockRead: jest.Mock;
jest.mock("../../../infra/cluster/content-worker/local-ocr", () => {
  mockRead = jest.fn();
  return {
    ...jest.requireActual("../../../infra/cluster/content-worker/local-ocr"),
    readScannedText: mockRead,
  };
});
jest.mock("@aws-sdk/client-s3", () => ({
  GetObjectCommand: class {
    constructor(readonly input: { Key: string }) {}
  },
  S3Client: class {
    async send(command: { input: { Key: string } }) {
      return { Body: { transformToByteArray: async () => Buffer.from(command.input.Key) } };
    }
  },
}));

import { linesFromTsv } from "../../../infra/cluster/content-worker/local-ocr";
import {
  GetDocumentTextDetectionCommand,
  StartDocumentTextDetectionCommand,
  TextractClient,
} from "../../../infra/cluster/content-worker/shims/client-textract";

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
const start = (Name: string) =>
  new StartDocumentTextDetectionCommand({
    DocumentLocation: { S3Object: { Bucket: "b", Name } },
  });

describe("linesFromTsv", () => {
  const row = (...cells: Array<string | number>) => cells.join("\t");

  it("joins words into lines with 0-1 positions and drops low-confidence noise", () => {
    const tsv = [
      row("level", "page_num", "block_num", "par_num", "line_num", "word_num", "left", "top", "width", "height", "conf", "text"),
      row(1, 1, 0, 0, 0, 0, 0, 0, 1000, 2000, -1, ""),
      row(5, 1, 1, 1, 1, 1, 100, 200, 100, 40, 95, "Field"),
      row(5, 1, 1, 1, 1, 2, 250, 200, 50, 40, 90, "Trip"),
      row(5, 1, 2, 1, 1, 1, 0, 900, 10, 10, 12, "~;"),
    ].join("\n");
    expect(linesFromTsv(tsv, 3)).toEqual([
      {
        BlockType: "LINE",
        Text: "Field Trip",
        Page: 3,
        Geometry: { BoundingBox: { Left: 0.1, Top: 0.1, Width: 0.2, Height: 0.02 } },
      },
    ]);
  });
});

describe("Textract stand-in", () => {
  beforeEach(() => mockRead.mockReset());

  it("reports progress, then the lines, reading the file once", async () => {
    let finish: (blocks: unknown[]) => void = () => undefined;
    mockRead.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const client = new TextractClient();
    const { JobId = "" } = await client.send(start("one.pdf"));
    const poll = new GetDocumentTextDetectionCommand({ JobId });
    await settle();
    expect(await client.send(poll)).toEqual({ JobStatus: "IN_PROGRESS" });
    finish([{ Text: "hello" }]);
    await settle();
    expect(await client.send(poll)).toEqual({
      JobStatus: "SUCCEEDED",
      Blocks: [{ Text: "hello" }],
    });
    expect(mockRead).toHaveBeenCalledTimes(1);
  });

  it("starts over when a restarted worker is asked for a job it doesn't know", async () => {
    mockRead.mockResolvedValue([]);
    const { JobId = "" } = await new TextractClient().send(start("two.pdf"));
    await settle();
    const poll = new GetDocumentTextDetectionCommand({ JobId });
    const client = new TextractClient();
    expect((await client.send(poll)).JobStatus).toBe("SUCCEEDED");
    // Collected results are dropped, so this is what a new process sees.
    expect((await client.send(poll)).JobStatus).toBe("IN_PROGRESS");
    await settle();
    expect((await client.send(poll)).JobStatus).toBe("SUCCEEDED");
    expect(mockRead.mock.calls.map(([bytes]) => String(bytes))).toEqual(["two.pdf", "two.pdf"]);
  });

  it("passes a reading failure on and keeps working", async () => {
    mockRead.mockRejectedValueOnce(new Error("bad scan")).mockResolvedValueOnce([]);
    const client = new TextractClient();
    const bad = await client.send(start("bad.pdf"));
    const good = await client.send(start("good.pdf"));
    await settle();
    await expect(
      client.send(new GetDocumentTextDetectionCommand({ JobId: bad.JobId ?? "" })),
    ).rejects.toThrow("bad scan");
    expect(
      (await client.send(new GetDocumentTextDetectionCommand({ JobId: good.JobId ?? "" }))).JobStatus,
    ).toBe("SUCCEEDED");
  });
});
