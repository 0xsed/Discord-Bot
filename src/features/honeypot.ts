
import {
  ChannelType,
  EmbedBuilder,
  Message,
  PermissionFlagsBits,
  SlashCommandBuilder,
  ChatInputCommandInteraction,
} from "discord.js";

interface HoneypotConfig {
  channelId: string;
  logChannelId: string;
  panelMessageId: string;
  bans: number;
}

const honeypotSettings = new Map<string, HoneypotConfig>();

// Blue Honeypot panel.
function createHoneypotPanel(bans: number, enabled = true) {
  return new EmbedBuilder()
    .setColor(0x3498db)
    .setTitle("Do not post here")
    .setDescription(
      enabled
        ? [
            "This channel is a trap for spam bots.",
            "",
            "**Anyone who sends a message here is banned automatically, and their triggering message is deleted.**",
            "",
            "If you are a real person: just leave this channel alone.",
          ].join("\n")
        : "The Honeypot system is currently disabled.",
    )
    .addFields({
      name: "Caught",
      value: `${bans}`,
    });
}

// Slash command.
export const honeypotCommand = new SlashCommandBuilder()
  .setName("honeypot")
  .setDescription("Manage the Honeypot system.")
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((subcommand) =>
    subcommand
      .setName("setup")
      .setDescription("Set up the Honeypot.")
      .addChannelOption((option) =>
        option
          .setName("channel")
          .setDescription("Honeypot trap channel.")
          .addChannelTypes(ChannelType.GuildText)
          .setRequired(true),
      )
      .addChannelOption((option) =>
        option
          .setName("log_channel")
          .setDescription("Evidence log channel.")
          .addChannelTypes(ChannelType.GuildText)
          .setRequired(true),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("disable")
      .setDescription("Disable the Honeypot."),
  );

// Setup and disable commands.
export async function handleHoneypotCommand(
  interaction: ChatInputCommandInteraction,
) {
  const guild = interaction.guild;

  if (!guild) {
    await interaction.reply({
      content: "This command can only be used in a server.",
      ephemeral: true,
    });
    return;
  }

  if (
    !interaction.memberPermissions?.has(
      PermissionFlagsBits.ManageGuild,
    )
  ) {
    await interaction.reply({
      content: "You need Manage Server permission.",
      ephemeral: true,
    });
    return;
  }

  const subcommand = interaction.options.getSubcommand();

  if (subcommand === "setup") {
    await interaction.deferReply({ ephemeral: true });

    try {
      const selectedChannel = interaction.options.getChannel(
        "channel",
        true,
      );

      const selectedLogChannel = interaction.options.getChannel(
        "log_channel",
        true,
      );

      const channel = await guild.channels.fetch(
        selectedChannel.id,
      );

      const logChannel = await guild.channels.fetch(
        selectedLogChannel.id,
      );

      if (
        !channel ||
        !logChannel ||
        channel.type !== ChannelType.GuildText ||
        logChannel.type !== ChannelType.GuildText
      ) {
        await interaction.editReply(
          "Please select valid server text channels.",
        );
        return;
      }

      if (channel.id === logChannel.id) {
        await interaction.editReply(
          "The Honeypot and log channels must be different.",
        );
        return;
      }

      const botMember = await guild.members.fetchMe();

      if (
        !botMember.permissions.has(
          PermissionFlagsBits.BanMembers,
        )
      ) {
        await interaction.editReply(
          "I need the Ban Members permission.",
        );
        return;
      }

      const trapPermissions = channel.permissionsFor(botMember);
      const logPermissions = logChannel.permissionsFor(botMember);

      if (
        !trapPermissions?.has([
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.EmbedLinks,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.ManageMessages,
        ])
      ) {
        await interaction.editReply(
          "I need View Channel, Send Messages, Embed Links, Read Message History, and Manage Messages in the Honeypot channel.",
        );
        return;
      }

      if (
        !logPermissions?.has([
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.EmbedLinks,
        ])
      ) {
        await interaction.editReply(
          "I need View Channel, Send Messages, and Embed Links in the evidence channel.",
        );
        return;
      }

      const panel = await channel.send({
        embeds: [createHoneypotPanel(0)],
      });

      honeypotSettings.set(guild.id, {
        channelId: channel.id,
        logChannelId: logChannel.id,
        panelMessageId: panel.id,
        bans: 0,
      });

      console.log(`[HONEYPOT] Enabled in ${guild.name}`);

      await interaction.editReply({
        content: [
          "Honeypot successfully activated.",
          "",
          `Trap channel: <#${channel.id}>`,
          `Evidence logs: <#${logChannel.id}>`,
          "Punishment: Permanent ban",
          "Evidence logging: Enabled",
          "Message cleanup: All accessible text channels",
        ].join("\n"),
      });
    } catch (error) {
      console.error("[HONEYPOT] Setup error:", error);

      await interaction.editReply(
        "Setup failed. Check the bot's permissions and terminal.",
      );
    }

    return;
  }

  if (subcommand === "disable") {
    await interaction.deferReply({ ephemeral: true });

    const config = honeypotSettings.get(guild.id);

    if (config) {
      try {
        const channel = await guild.channels.fetch(
          config.channelId,
        );

        if (channel?.type === ChannelType.GuildText) {
          const panel = await channel.messages
            .fetch(config.panelMessageId)
            .catch(() => null);

          if (panel) {
            await panel.edit({
              embeds: [
                createHoneypotPanel(config.bans, false),
              ],
            });
          }
        }
      } catch (error) {
        console.error("[HONEYPOT] Panel update failed:", error);
      }
    }

    honeypotSettings.delete(guild.id);

    await interaction.editReply(
      "Honeypot has been disabled.",
    );

    console.log(`[HONEYPOT] Disabled in ${guild.name}`);
  }
}

// Delete a member's messages from all accessible
// regular text and announcement channels.
async function deleteMemberMessages(
  guild: NonNullable<Message["guild"]>,
  userId: string,
) {
  let deleted = 0;
  let failed = 0;
  let skipped = 0;

  const botMember = await guild.members.fetchMe();

  for (const channel of guild.channels.cache.values()) {
    if (
      channel.type !== ChannelType.GuildText &&
      channel.type !== ChannelType.GuildAnnouncement
    ) {
      continue;
    }

    const permissions = channel.permissionsFor(botMember);

    if (
      !permissions?.has([
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.ManageMessages,
      ])
    ) {
      skipped++;

      console.log(
        `[HONEYPOT] Skipped #${channel.name}: missing permissions.`,
      );

      continue;
    }

    console.log(
      `[HONEYPOT] Scanning #${channel.name}...`,
    );

    let before: string | undefined;

    try {
      while (true) {
        const batch = await channel.messages.fetch({
          limit: 100,
          ...(before ? { before } : {}),
        });

        if (batch.size === 0) break;

        const messages = [...batch.values()];

        // Save pagination cursor before deleting messages.
        before = messages[messages.length - 1].id;

        for (const oldMessage of messages) {
          if (oldMessage.author.id !== userId) continue;

          try {
            await oldMessage.delete();
            deleted++;
          } catch (error) {
            failed++;

            console.error(
              `[HONEYPOT] Could not delete message ${oldMessage.id} in #${channel.name}:`,
              error,
            );
          }
        }

        if (batch.size < 100) break;
      }
    } catch (error) {
      failed++;

      console.error(
        `[HONEYPOT] Could not scan #${channel.name}:`,
        error,
      );
    }
  }

  return {
    deleted,
    failed,
    skipped,
  };
}

// Process Honeypot messages.
export async function handleHoneypotMessage(
  message: Message,
) {
  if (!message.guild || message.author.bot) return;

  const guild = message.guild;
  const config = honeypotSettings.get(guild.id);

  console.log(
    `[MESSAGE EVENT] ${message.author.tag} in ${message.channel.id}`,
  );

  if (!config) return;
  if (message.channel.id !== config.channelId) return;

  console.log(
    `[HONEYPOT] Trigger detected: ${message.author.tag}`,
  );

  try {
    const member = await guild.members.fetch(
      message.author.id,
    );

    // Exempt administrators and Manage Server moderators.
    if (
      member.permissions.has(PermissionFlagsBits.Administrator) ||
      member.permissions.has(PermissionFlagsBits.ManageGuild)
    ) {
      console.log("[HONEYPOT] Exempt member ignored.");
      return;
    }

    const botMember = await guild.members.fetchMe();

    if (
      member.roles.highest.comparePositionTo(
        botMember.roles.highest,
      ) >= 0
    ) {
      console.log(
        `[HONEYPOT] Cannot ban ${message.author.tag}: role hierarchy.`,
      );
      return;
    }

    // Fetch evidence channel.
    const logChannel = await guild.channels.fetch(
      config.logChannelId,
    );

    if (
      !logChannel ||
      logChannel.type !== ChannelType.GuildText
    ) {
      console.error(
        "[HONEYPOT] Evidence channel unavailable. No ban performed.",
      );
      return;
    }

    // Save the triggering message as evidence first.
    const evidence = new EmbedBuilder()
      .setColor(0x3498db)
      .setTitle("Honeypot Triggered")
      .addFields(
        {
          name: "Member",
          value: `${message.author.tag}\n${message.author.id}`,
        },
        {
          name: "Channel",
          value: `<#${message.channel.id}>`,
        },
        {
          name: "Message",
          value:
            message.content.slice(0, 1000) ||
            "[No text content]",
        },
        {
          name: "Attachments",
          value:
            message.attachments
              .map((attachment) => attachment.url)
              .join("\n")
              .slice(0, 1000) || "None",
        },
        {
          name: "Timestamp",
          value: `<t:${Math.floor(
            message.createdTimestamp / 1000,
          )}:F>`,
        },
        {
          name: "Punishment",
          value: "Permanent ban",
        },
      )
      .setTimestamp();

    const logMessage = await logChannel.send({
      embeds: [evidence],
    });

    console.log(
      `[HONEYPOT] Evidence saved for ${message.author.tag}`,
    );

    // Notify the member. A failed DM does not stop moderation.
    try {
      await message.author.send({
        embeds: [
          new EmbedBuilder()
            .setColor(0x3498db)
            .setTitle("You have been permanently banned")
            .setDescription(
              [
                `You have been banned from **${guild.name}**.`,
                "",
                "**Reason:**",
                "You sent a message in the server's designated Honeypot channel.",
                "",
                "This channel is reserved for spam-bot detection. Sending messages in this channel automatically results in a permanent ban.",
              ].join("\n"),
            )
            .addFields({
              name: "Punishment",
              value: "Permanent Ban",
            })
            .setFooter({
              text: "ShiroBot • Automatic Moderation",
            })
            .setTimestamp(),
        ],
      });

      console.log(
        `[HONEYPOT] DM sent to ${message.author.tag}`,
      );
    } catch (error) {
      console.log(
        `[HONEYPOT] Could not DM ${message.author.tag}.`,
      );
    }

    // Delete the triggering message.
    await message.delete().catch((error) => {
      console.error(
        "[HONEYPOT] Trigger message deletion failed:",
        error,
      );
    });

    // Clean the member's messages across accessible text channels.
    const cleanup = await deleteMemberMessages(
      guild,
      message.author.id,
    );

    console.log(
      `[HONEYPOT] Cleanup complete. Deleted: ${cleanup.deleted}, Failed: ${cleanup.failed}, Skipped channels: ${cleanup.skipped}`,
    );

    // Permanently ban the member.
    try {
      await guild.members.ban(message.author.id, {
        reason: "Triggered the server Honeypot.",
      });

      config.bans++;

      console.log(
        `[HONEYPOT] Banned ${message.author.tag}. Total caught: ${config.bans}`,
      );

      // Update the public panel counter.
      try {
        const panelChannel = await guild.channels.fetch(
          config.channelId,
        );

        if (panelChannel?.type === ChannelType.GuildText) {
          const panel = await panelChannel.messages
            .fetch(config.panelMessageId)
            .catch(() => null);

          if (panel) {
            await panel.edit({
              embeds: [
                createHoneypotPanel(config.bans),
              ],
            });
          }
        }
      } catch (error) {
        console.error(
          "[HONEYPOT] Panel update failed:",
          error,
        );
      }

      // Update evidence with the final moderation result.
      await logMessage.edit({
        embeds: [
          EmbedBuilder.from(evidence).addFields(
            {
              name: "Result",
              value: "Successfully banned.",
            },
            {
              name: "Messages deleted",
              value: `${cleanup.deleted}`,
              inline: true,
            },
            {
              name: "Deletion failures",
              value: `${cleanup.failed}`,
              inline: true,
            },
            {
              name: "Skipped channels",
              value: `${cleanup.skipped}`,
              inline: true,
            },
          ),
        ],
      });
    } catch (error) {
      console.error("[HONEYPOT] Ban failed:", error);

      await logMessage.edit({
        embeds: [
          EmbedBuilder.from(evidence).addFields({
            name: "Result",
            value:
              "Ban failed. Check Ban Members permission and role hierarchy.",
          }),
        ],
      });
    }
  } catch (error) {
    console.error(
      "[HONEYPOT] Message handling failed:",
      error,
    );
  }
}
