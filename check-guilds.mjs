import { Client, GatewayIntentBits } from 'discord.js';
import dotenv from 'dotenv';
dotenv.config();

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.once('ready', () => {
  console.log('Bot ada di server:');
  if (client.guilds.cache.size === 0) {
    console.log('  (tidak ada server — bot belum diinvite)');
  } else {
    client.guilds.cache.forEach(g => console.log(' -', g.name, '|', g.id));
  }
  client.destroy();
  process.exit(0);
});
client.login(process.env.DISCORD_TOKEN);
