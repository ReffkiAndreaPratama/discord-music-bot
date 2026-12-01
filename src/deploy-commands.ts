import { REST, Routes } from "discord.js";
import { commands } from "./commands/index.js";
import { config } from "./config.js";

async function main(): Promise<void> {
  if (!config.clientId) {
    console.error(
      "DISCORD_CLIENT_ID belum diisi di .env (Application ID dari Discord Developer Portal).",
    );
    process.exit(1);
  }

  const body = commands.map((command) => command.data.toJSON());
  const rest = new REST({ version: "10" }).setToken(config.token);

  const route = config.guildId
    ? Routes.applicationGuildCommands(config.clientId, config.guildId)
    : Routes.applicationCommands(config.clientId);

  console.log(
    `[deploy] Mendaftarkan ${body.length} command ${
      config.guildId ? `di guild ${config.guildId}` : "secara global"
    }...`,
  );

  const result = (await rest.put(route, { body })) as unknown[];
  console.log(`[deploy] Selesai. ${result.length} command terdaftar.`);

  if (!config.guildId) {
    console.log(
      "[deploy] Command global bisa butuh beberapa menit untuk muncul. Untuk tes cepat, isi DISCORD_GUILD_ID.",
    );
  }
}

main().catch((error: unknown) => {
  console.error("[deploy] Gagal mendaftarkan command:", error);
  process.exit(1);
});
