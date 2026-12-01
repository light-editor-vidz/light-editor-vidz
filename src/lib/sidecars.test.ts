import { describe, expect, it } from "vitest";
import tauriConfig from "../../src-tauri/tauri.conf.json";
import resolver from "../../crates/scene-core/src/ffmpeg_path.rs?raw";
import fetchScript from "../../scripts/fetch-ffmpeg.mjs?raw";

// The .deb and .rpm install every sidecar into /usr/bin. A sidecar named like a system command
// (`ffmpeg`) takes the file the distribution package needs: dpkg then fails to install it, and
// every application depending on it.
describe("bundled sidecars", () => {
  const names = tauriConfig.bundle.externalBin.map((path) => path.replace("binaries/", ""));

  it("never takes the name of a system command", () => {
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(name).toMatch(/-lev$/);
  });

  it("is looked up by the application under the same name", () => {
    for (const name of names) expect(resolver).toContain(`: &str = "${name}";`);
  });

  it("is downloaded under the same name", () => {
    expect(fetchScript).toContain("`${name}-lev-${triple}`");
  });
});
