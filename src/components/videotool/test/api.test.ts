import "./setup";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ask } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { getApi, type QueueJob } from "../api";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (p: string) => `asset://localhost/${encodeURIComponent(p)}`,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn() }));

const mockInvoke = vi.mocked(invoke);
const mockListen = vi.mocked(listen);
const mockAsk = vi.mocked(ask);

let handlers: Record<string, (e: { payload: unknown }) => void>;

/** L'API réelle (Tauri), sans la maquette que les tests de composants installent. */
function realApi() {
  window.electronAPI = {};
  return getApi();
}

const job = (over: Partial<QueueJob> = {}): QueueJob => ({
  id: 7,
  name: "out.mp4",
  format: "mp4",
  status: "queued",
  progress: 0,
  outputPath: "/videos/out.mp4",
  error: null,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  handlers = {};
  mockListen.mockImplementation(((event: string, handler: (e: { payload: unknown }) => void) => {
    handlers[event] = handler;
    return Promise.resolve(() => {});
  }) as unknown as typeof listen);
});

describe("video API — files", () => {
  it("opens a video through the engine dialog", async () => {
    mockInvoke.mockResolvedValue("/v/a.mp4");
    expect(await realApi().openVideo()).toBe("/v/a.mp4");
    expect(mockInvoke).toHaveBeenCalledWith("video_pick_file");
  });

  it("a file URL is authorised first, then served through the asset protocol", async () => {
    mockInvoke.mockResolvedValue(undefined);
    const url = await realApi().toFileUrl("/v/a b.mp4");
    expect(mockInvoke).toHaveBeenCalledWith("audio_allow_asset", { path: "/v/a b.mp4" });
    expect(url).toBe("asset://localhost/%2Fv%2Fa%20b.mp4");
  });

  it("previews through the engine and returns a playable URL", async () => {
    mockInvoke.mockResolvedValue({ path: "/tmp/p.webm", transcoded: true });
    expect(await realApi().previewVideo("/v/a.avi")).toBe("asset://localhost/%2Ftmp%2Fp.webm");
    expect(mockInvoke).toHaveBeenCalledWith("video_preview", { path: "/v/a.avi", force: false, owner: "" });
  });

  it("reads a subtitle file as a path and its decoded content", async () => {
    mockInvoke.mockResolvedValueOnce({ path: "/s/a.srt", content: "1\n..." }).mockResolvedValueOnce(null);
    expect(await realApi().openSubtitleFile()).toEqual({ filePath: "/s/a.srt", content: "1\n..." });
    expect(await realApi().openSubtitleFile()).toBeNull();
  });

  it("no file path can be read from a DOM drop (drops go through the window)", () => {
    expect(realApi().getPathForFile(new File([""], "a.mp4"))).toBe("");
  });
});

describe("video API — saving", () => {
  it("returns the chosen path, or null when the dialog is closed", async () => {
    mockInvoke.mockResolvedValueOnce({ path: "/o/a.mp4", confirm_overwrite: false }).mockResolvedValueOnce(null);
    expect(await realApi().saveVideo("a.mp4", "mp4")).toBe("/o/a.mp4");
    expect(mockInvoke).toHaveBeenCalledWith("video_pick_output", { defaultName: "a.mp4", format: "mp4" });
    expect(await realApi().saveVideo()).toBeNull();
  });

  it("asks before replacing a file the native dialog did not confirm", async () => {
    mockInvoke.mockResolvedValue({ path: "/o/a.mp4", confirm_overwrite: true });
    mockAsk.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(await realApi().saveVideo("a", "mp4")).toBe("/o/a.mp4");
    expect(mockAsk.mock.calls[0][0]).toBe("a.mp4 already exists. Replace it?");
    expect(await realApi().saveVideo("a", "mp4")).toBeNull();
  });
});

describe("video API — frame capture", () => {
  it("captures a frame through the engine", async () => {
    mockInvoke.mockResolvedValueOnce("/tmp/lev_capture_x.png");
    expect(await realApi().captureFrame("/v/a.mp4", 4.5)).toBe("/tmp/lev_capture_x.png");
    expect(mockInvoke).toHaveBeenCalledWith("video_capture_frame", { path: "/v/a.mp4", time: 4.5 });
  });

  it("copies a capture only to the destination the user picked", async () => {
    mockInvoke
      .mockResolvedValueOnce({ path: "/o/a.png", confirm_overwrite: false })
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(null);
    expect(await realApi().saveCapture("/tmp/c.png", "a.png")).toBe("/o/a.png");
    expect(mockInvoke).toHaveBeenCalledWith("video_pick_capture_output", { defaultName: "a.png" });
    expect(mockInvoke).toHaveBeenCalledWith("video_save_capture", { capture: "/tmp/c.png", destination: "/o/a.png" });
    // Dialogue fermé : rien n'est copié.
    mockInvoke.mockClear();
    expect(await realApi().saveCapture("/tmp/c.png", "a.png")).toBeNull();
    expect(mockInvoke).toHaveBeenCalledTimes(1);
  });

  it("asks before replacing a file the native dialog did not confirm, and copies nothing on refusal", async () => {
    mockInvoke.mockResolvedValue({ path: "/o/a.png", confirm_overwrite: true });
    mockAsk.mockResolvedValueOnce(false);
    expect(await realApi().saveCapture("/tmp/c.png", "a")).toBeNull();
    expect(mockInvoke).not.toHaveBeenCalledWith("video_save_capture", expect.anything());
  });
});

describe("video API — queue and capabilities", () => {
  it("forwards the queue commands", async () => {
    mockInvoke.mockResolvedValue(3);
    const api = realApi();
    expect(await api.queueAdd({ a: 1 })).toEqual({ id: 3 });
    expect(mockInvoke).toHaveBeenCalledWith("video_queue_add", { options: { a: 1 } });
    await api.queueCancel(3);
    await api.queueClearFinished();
    await api.getCapabilities();
    expect(mockInvoke).toHaveBeenCalledWith("video_queue_cancel", { id: 3 });
    expect(mockInvoke).toHaveBeenCalledWith("video_queue_clear_finished");
    expect(mockInvoke).toHaveBeenCalledWith("video_capabilities");
  });

  it("reveals only a finished job", async () => {
    mockInvoke.mockResolvedValue([job({ id: 1, status: "done" }), job({ id: 2, status: "running" })]);
    const api = realApi();
    await api.queueReveal(1);
    await api.queueReveal(2);
    await api.queueReveal(99);
    expect(revealItemInDir).toHaveBeenCalledTimes(1);
    expect(revealItemInDir).toHaveBeenCalledWith("/videos/out.mp4");
  });

  it("lists recents with the fields the list needs", async () => {
    mockInvoke.mockResolvedValue([{ path: "/v/a.mp4", name: "a.mp4", dir: "/v" }]);
    expect(await realApi().listRecent()).toEqual([
      { kind: "video", openedAt: 0, path: "/v/a.mp4", name: "a.mp4", dir: "/v" },
    ]);
    await realApi().removeRecent("/v/a.mp4");
    await realApi().clearRecent();
    expect(mockInvoke).toHaveBeenCalledWith("video_recent_forget", { path: "/v/a.mp4" });
    expect(mockInvoke).toHaveBeenCalledWith("video_recent_forget", { path: null });
  });

  it("subscribes to the queue and to the preview progress", async () => {
    const seen: QueueJob[][] = [];
    const off = realApi().onQueueUpdate((jobs) => seen.push(jobs));
    await Promise.resolve();
    handlers["video-queue"]({ payload: [job()] });
    expect(seen).toEqual([[job()]]);
    off();
    const progress: number[] = [];
    realApi().onPreviewProgress((p) => progress.push(p));
    await Promise.resolve();
    handlers["video-preview-progress"]({ payload: { owner: "", percent: 40 } });
    expect(progress).toEqual([40]);
  });

  it("keeps preview, cancellation and progress of one tab away from another", async () => {
    window.electronAPI = {};
    const a = getApi("tab-a");
    const b = getApi("tab-b");
    const seenA: number[] = [];
    const seenB: number[] = [];
    a.onPreviewProgress((p) => seenA.push(p));
    b.onPreviewProgress((p) => seenB.push(p));
    await Promise.resolve();
    // Both tabs listen to the same event: each one sees every payload, and keeps only its own.
    const emit = (payload: unknown) =>
      mockListen.mock.calls.forEach(
        ([event, cb]) => event === "video-preview-progress" && (cb as (e: { payload: unknown }) => void)({ payload }),
      );
    emit({ owner: "tab-a", percent: 10 });
    emit({ owner: "tab-b", percent: 70 });
    expect(seenA).toEqual([10]);
    expect(seenB).toEqual([70]);

    mockInvoke.mockResolvedValue({ path: "/v/a.mp4", transcoded: false });
    await a.previewVideo("/v/a.mp4");
    expect(mockInvoke).toHaveBeenCalledWith("video_preview", { path: "/v/a.mp4", force: false, owner: "tab-a" });
    await a.cancelFfmpeg();
    expect(mockInvoke).toHaveBeenCalledWith("video_cancel_preview", { owner: "tab-a" });
    expect(mockInvoke).not.toHaveBeenCalledWith("video_cancel_preview", { owner: "tab-b" });
  });
});

describe("video API — a dialog export waits for its job", () => {
  async function start() {
    mockInvoke.mockResolvedValue(7);
    const api = realApi();
    const progress: number[] = [];
    api.onProgress((p) => progress.push(p));
    const done = api.exportVideo({ inputPath: "/i", outputPath: "/videos/out.mp4" } as never);
    await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("video_queue_list"));
    return { api, done, progress };
  }

  it("does not wait forever for a job that ended before it was watched", async () => {
    mockInvoke.mockImplementation((async (cmd: string) =>
      cmd === "video_queue_add" ? 7 : [job({ status: "error", error: "bad filter" })]) as never);
    await expect(realApi().exportVideo({ inputPath: "/i", outputPath: "/o.mp4" } as never)).rejects.toThrow(
      "bad filter",
    );
  });

  it("resolves when the job is done, reporting its progress on the way", async () => {
    const { done, progress } = await start();
    handlers["video-queue"]({ payload: [job({ status: "running", progress: 30 })] });
    handlers["video-queue"]({ payload: [job({ id: 99, status: "done" })] });
    handlers["video-queue"]({ payload: [job({ status: "done", progress: 100 })] });
    await expect(done).resolves.toEqual({ success: true, outputPath: "/videos/out.mp4" });
    expect(progress).toEqual([30, 100]);
  });

  it("rejects with the job error", async () => {
    const { done } = await start();
    handlers["video-queue"]({ payload: [job({ status: "error", error: "disk full" })] });
    await expect(done).rejects.toThrow("disk full");
  });

  it('rejects with "cancelled" when the job is cancelled, and Stop cancels it', async () => {
    const { api, done } = await start();
    await api.cancelFfmpeg();
    expect(mockInvoke).toHaveBeenCalledWith("video_queue_cancel", { id: 7 });
    expect(mockInvoke).toHaveBeenCalledWith("video_cancel_preview", { owner: "" });
    handlers["video-queue"]({ payload: [job({ status: "cancelled" })] });
    await expect(done).rejects.toThrow("cancelled");
  });
});

describe("getApi", () => {
  it("lets a test double override single functions", async () => {
    window.electronAPI = { openVideo: async () => "/double.mp4" };
    expect(await getApi().openVideo()).toBe("/double.mp4");
  });
});
