import assert from "node:assert/strict";
import test from "node:test";

process.env.DISCORD_TOKEN = "test-token";

test("slash commands terdaftar lengkap", async () => {
  const { commands } = await import("../src/commands/index.ts");

  const expected = [
    "play",
    "skip",
    "pause",
    "resume",
    "stop",
    "volume",
    "queue",
    "nowplaying",
    "help",
  ];
  for (const name of expected) assert.ok(commands.has(name), `command ${name} hilang`);

  const play = commands.get("play")!.data.toJSON();
  const options = (play.options ?? []).map((option) => option.name);
  assert.deepEqual(options, ["query", "next"]);

  const volume = commands.get("volume")!.data.toJSON();
  const volumeOption = volume.options?.[0] as { min_value?: number; max_value?: number } | undefined;
  assert.equal(volumeOption?.min_value, 0);
  assert.equal(volumeOption?.max_value, 150);
});
