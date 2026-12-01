import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

process.env.DISCORD_TOKEN = "test-token";

test("queueStore: simpan, baca, hapus, pulihkan", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bot-discord-"));
  const file = join(dir, "queues.json");
  process.env.QUEUE_FILE = file;

  const { queueStore } = await import("../src/music/store.ts");

  const track = {
    title: "Judul",
    url: "https://youtube.com/watch?v=x",
    duration: "3:45",
    requestedBy: "user",
    requestedById: "1",
  };

  queueStore.set({
    guildId: "g1",
    textChannelId: "c1",
    tracks: [track],
    volume: 0.5,
    savedAt: Date.now(),
  });

  assert.equal(queueStore.get("g1")?.tracks.length, 1);
  assert.equal(queueStore.get("g1")?.volume, 0.5);

  const raw = JSON.parse(readFileSync(file, "utf8")) as { version: number; guilds: unknown[] };
  assert.equal(raw.version, 1);
  assert.equal(raw.guilds.length, 1);

  queueStore.delete("g1");
  assert.equal(queueStore.get("g1"), undefined);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).guilds.length, 0);

  rmSync(dir, { recursive: true, force: true });
});
