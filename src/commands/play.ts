import { EmbedBuilder, SlashCommandBuilder } from "discord.js";
import type { Command } from "./types.js";
import {
  assertNotInOtherChannel,
  colors,
  requireActiveQueue,
  requireVoice,
  UserError,
} from "./helpers.js";
import { resolveTrack } from "../music/youtube.js";
import type { Track } from "../types.js";
import { truncate } from "../utils/format.js";

export const playCommand: Command = {
  data: new SlashCommandBuilder()
    .setName("play")
    .setDescription("Putar lagu dari YouTube (judul atau URL)")
    .addStringOption((option) =>
      option
        .setName("query")
        .setDescription("Judul lagu, kata kunci, atau URL YouTube")
        .setRequired(true)
        .setMaxLength(500),
    )
    .addBooleanOption((option) =>
      option
        .setName("next")
        .setDescription("Sisipkan sebagai lagu berikutnya (bukan di akhir antrean)"),
    ),

  async execute(interaction, manager) {
    await interaction.deferReply();

    const channel = requireVoice(interaction);
    assertNotInOtherChannel(interaction, manager, channel);

    const query = interaction.options.getString("query", true);
    const next = interaction.options.getBoolean("next") ?? false;

    let resolved;
    try {
      resolved = await resolveTrack(query);
    } catch (error) {
      console.error("[play] Gagal resolve lagu:", error);
      const detail = error instanceof Error ? truncate(error.message, 200) : "unknown error";
      throw new UserError(`Gagal mencari lagu: ${detail}`);
    }

    const track: Track = {
      ...resolved,
      requestedBy: interaction.user.username,
      requestedById: interaction.user.id,
    };

    let result;
    try {
      result = await manager.enqueue(
        interaction.guild!,
        channel,
        interaction.channelId,
        track,
        next,
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Gagal menambahkan lagu.";
      throw new UserError(detail);
    }

    const embed = new EmbedBuilder()
      .setColor(colors.success)
      .setAuthor({
        name: result.started ? "▶️ Memutar sekarang" : "➕ Ditambahkan ke antrean",
      })
      .setTitle(truncate(track.title, 250))
      .setURL(track.url)
      .setDescription(
        result.started
          ? `Diminta oleh <@${track.requestedById}>`
          : `Posisi **#${result.position}** • Diminta oleh <@${track.requestedById}>`,
      )
      .addFields(
        { name: "Durasi", value: track.duration, inline: true },
        { name: "Channel", value: `${channel}`, inline: true },
      );

    if (track.thumbnail) embed.setThumbnail(track.thumbnail);

    await interaction.editReply({ embeds: [embed] });
  },
};
