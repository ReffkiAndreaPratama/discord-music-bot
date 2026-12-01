import "dotenv/config";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Environment variable ${name} tidak ditemukan. Isi file .env`);
  return value;
}

export const config = {
  token: requireEnv("DISCORD_TOKEN"),
  clientId: requireEnv("DISCORD_CLIENT_ID"),
  guildId: process.env.DISCORD_GUILD_ID ?? "",
  prefix: process.env.PREFIX ?? ">",
  defaultVolume: parseFloat(process.env.DEFAULT_VOLUME ?? "0.6"),
  idleLeaveSeconds: parseInt(process.env.IDLE_LEAVE_SECONDS ?? "300", 10),
  maxQueue: parseInt(process.env.MAX_QUEUE ?? "100", 10),
  ownerId: process.env.OWNER_ID ?? "",
};
