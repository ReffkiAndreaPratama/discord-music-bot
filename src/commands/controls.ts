import { SlashCommandBuilder } from "discord.js";
import type { Command } from "./types.js";
import {
  requireActiveQueue,
  successEmbed,
  UserError,
} from "./helpers.js";
import { truncate } from "../utils/format.js";

export const skipCommand: Command = {
  data: new SlashCommandBuilder()
    .setName("skip")
    .setDescription("Lewati lagu yang sedang diputar"),
  async execute(interaction, manager) {
    await interaction.deferReply();
    requireActiveQueue(interaction, manager);

    const skipped = manager.skip(interaction.guildId!);
    if (!skipped) {
      throw new UserError("Tidak ada lagu yang sedang diputar.");
    }

    await interaction.editReply({
      embeds: [successEmbed(`⏭️ Melewati **${truncate(skipped.title, 150)}**.`)],
    });
  },
};

export const pauseCommand: Command = {
  data: new SlashCommandBuilder()
    .setName("pause")
    .setDescription("Jeda lagu yang sedang diputar"),
  async execute(interaction, manager) {
    await interaction.deferReply();
    const { queue } = requireActiveQueue(interaction, manager);

    if (!queue.current) {
      throw new UserError("Tidak ada lagu yang sedang diputar.");
    }
    if (!manager.pause(interaction.guildId!)) {
      throw new UserError("Lagu sudah dalam keadaan pause.");
    }

    await interaction.editReply({
      embeds: [successEmbed("⏸️ Lagu dijeda. Gunakan `/resume` untuk melanjutkan.")],
    });
  },
};

export const resumeCommand: Command = {
  data: new SlashCommandBuilder()
    .setName("resume")
    .setDescription("Lanjutkan lagu yang dijeda"),
  async execute(interaction, manager) {
    await interaction.deferReply();
    const { queue } = requireActiveQueue(interaction, manager);

    if (!queue.current) {
      throw new UserError("Tidak ada lagu yang sedang diputar.");
    }
    if (!manager.resume(interaction.guildId!)) {
      throw new UserError("Lagu tidak sedang dijeda.");
    }

    await interaction.editReply({
      embeds: [successEmbed("▶️ Lagu dilanjutkan.")],
    });
  },
};

export const stopCommand: Command = {
  data: new SlashCommandBuilder()
    .setName("stop")
    .setDescription("Hentikan musik, kosongkan antrean, dan keluar dari voice"),
  async execute(interaction, manager) {
    await interaction.deferReply();
    requireActiveQueue(interaction, manager);

    manager.stop(interaction.guildId!);
    await interaction.editReply({
      embeds: [successEmbed("⏹️ Musik dihentikan, antrean dibersihkan, dan aku keluar dari voice channel.")],
    });
  },
};

export const volumeCommand: Command = {
  data: new SlashCommandBuilder()
    .setName("volume")
    .setDescription("Atur volume pemutaran (0-150%)")
    .addIntegerOption((option) =>
      option
        .setName("persen")
        .setDescription("Volume 0 sampai 150")
        .setRequired(true)
        .setMinValue(0)
        .setMaxValue(150),
    ),
  async execute(interaction, manager) {
    await interaction.deferReply();
    requireActiveQueue(interaction, manager);

    const percent = interaction.options.getInteger("persen", true);
    const applied = manager.setVolume(interaction.guildId!, percent / 100);
    if (applied === undefined) {
      throw new UserError("Tidak ada musik yang sedang diputar.");
    }

    await interaction.editReply({
      embeds: [
        successEmbed(
          `🔊 Volume diatur ke **${Math.round(applied * 100)}%** (maksimal 150%).`,
        ),
      ],
    });
  },
};
