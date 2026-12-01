import { Collection } from "discord.js";
import type { Command } from "./types.js";
import { helpCommand, nowPlayingCommand, queueCommand } from "./info.js";
import {
  pauseCommand,
  resumeCommand,
  skipCommand,
  stopCommand,
  volumeCommand,
} from "./controls.js";
import { playCommand } from "./play.js";

export const commands = new Collection<string, Command>();

for (const command of [
  playCommand,
  skipCommand,
  pauseCommand,
  resumeCommand,
  stopCommand,
  volumeCommand,
  queueCommand,
  nowPlayingCommand,
  helpCommand,
]) {
  commands.set(command.data.name, command);
}

export type { Command };
