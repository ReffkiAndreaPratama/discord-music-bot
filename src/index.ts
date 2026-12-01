import { Client, GatewayIntentBits, ActivityType } from "discord.js";
import { config } from "./config.js";
import { initDistube, handleMusicCommand } from "./music.js";

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.MessageContent,
  ],
});

initDistube(client);

client.once("ready", () => {
  console.log(`✅ Login sebagai ${client.user?.tag}`);
  client.user?.setActivity(">p nama lagu", { type: ActivityType.Listening });
});

// Handle prefix commands
client.on("messageCreate", (message) => {
  // Debug: log semua pesan yang masuk
  if (!message.author.bot) {
    console.log(`[MSG] ${message.author.tag}: ${message.content}`);
  }
  void handleMusicCommand(message);
});

// Graceful shutdown
const shutdown = (signal: string) => {
  console.log(`\n${signal} diterima, menghentikan bot...`);
  client.destroy();
  process.exit(0);
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

await client.login(config.token);
