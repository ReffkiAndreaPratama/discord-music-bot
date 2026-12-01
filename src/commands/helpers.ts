import {
  EmbedBuilder,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type VoiceBasedChannel,
} from "discord.js";
import type { MusicManager } from "../music/manager.js";
import type { GuildQueue } from "../types.js";

export const colors = {
  primary: 0x5865f2,
  success: 0x57f287,
  danger: 0xed4245,
  muted: 0x95a5a6,
} as const;

/** Error yang aman ditampilkan ke pengguna apa adanya. */
export class UserError extends Error {}

export function errorEmbed(message: string): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(colors.danger)
    .setTitle("❌ Tidak bisa dilakukan")
    .setDescription(message);
}

export function successEmbed(message: string): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(colors.success)
    .setDescription(message);
}

/** Pastikan perintah dipakai di server dan user sedang berada di voice channel. */
export function requireVoice(interaction: ChatInputCommandInteraction): VoiceBasedChannel {
  if (!interaction.inCachedGuild()) {
    throw new UserError("Perintah ini hanya bisa dipakai di dalam server.");
  }

  const channel = interaction.member.voice.channel;
  if (!channel) {
    throw new UserError("Masuk ke voice channel dulu ya, baru jalankan perintah ini.");
  }

  const me = interaction.guild.members.me;
  if (me) {
    const permissions = channel.permissionsFor(me);
    const canConnect = permissions?.has(PermissionFlagsBits.Connect) ?? false;
    const canSpeak = permissions?.has(PermissionFlagsBits.Speak) ?? false;
    if (!canConnect || !canSpeak) {
      throw new UserError(
        `Aku tidak punya izin **Connect** dan **Speak** di ${channel}. Beri izin lalu coba lagi.`,
      );
    }
  }

  return channel;
}

/**
 * Untuk perintah yang mengontrol pemutaran: user harus di voice channel yang sama
 * dengan bot, dan antrean harus ada.
 */
export function requireActiveQueue(
  interaction: ChatInputCommandInteraction,
  manager: MusicManager,
): { queue: GuildQueue; channel: VoiceBasedChannel } {
  const channel = requireVoice(interaction);
  const guildId = interaction.guildId!;
  const queue = manager.get(guildId);

  if (!queue) {
    throw new UserError("Tidak ada musik yang sedang diputar. Gunakan `/play` dulu.");
  }

  const botChannelId = queue.connection.joinConfig.channelId;
  if (botChannelId !== channel.id) {
    throw new UserError(
      `Aku sedang memutar musik di <#${botChannelId}>. Gabung ke channel itu dulu.`,
    );
  }

  return { queue, channel };
}

/** Cegah bot ditarik keluar dari voice channel lain tanpa izin. */
export function assertNotInOtherChannel(
  interaction: ChatInputCommandInteraction,
  manager: MusicManager,
  channel: VoiceBasedChannel,
): void {
  const queue = manager.get(interaction.guildId!);
  const botChannelId = queue?.connection.joinConfig.channelId;
  if (botChannelId && botChannelId !== channel.id) {
    throw new UserError(
      `Aku sedang memutar musik di <#${botChannelId}>. Gabung ke channel itu atau gunakan \`/stop\` dulu.`,
    );
  }
}
