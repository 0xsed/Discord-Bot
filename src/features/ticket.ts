
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  ChannelType,
  ChatInputCommandInteraction,
  EmbedBuilder,
  Interaction,
  Message,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuInteraction,
} from "discord.js";

// ==========================================
// CONFIGURATION
// ==========================================

const TICKET_CATEGORY_ID = process.env.TICKET_CATEGORY_ID;
const TICKET_SUPPORT_ROLE_ID = process.env.TICKET_SUPPORT_ROLE_ID;
const TICKET_LOG_CHANNEL_ID = process.env.TICKET_LOG_CHANNEL_ID;

// ==========================================
// COMMAND
// ==========================================

export const ticketSetupCommand = new SlashCommandBuilder()
  .setName("ticket-setup")
  .setDescription("Create the ticket panel.")
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild);

// ==========================================
// TICKET CATEGORIES
// ==========================================

const categories = [
  {
    label: "General Support",
    description: "Get help with general questions.",
    value: "general",
    message:
      "Thank you for contacting General Support!\n\nPlease describe your concern in detail so our support team can assist you. We'll be with you shortly.",
  },
  {
    label: "Report",
    description: "Report a user or an issue.",
    value: "report",
    message:
      "Thank you for submitting a report!\n\nPlease provide the username of the person you're reporting, explain what happened, and include any screenshots or evidence if available.",
  },
  {
    label: "Partnership",
    description: "Business and partnership inquiries.",
    value: "partnership",
    message:
      "Thank you for your interest in partnering with us!\n\nPlease introduce your project or organization and share your proposal, goals, and relevant links. Our team will review your inquiry.",
  },
];

// ==========================================
// CUSTOM IDS
// ==========================================

const OPEN_BUTTON = "ticket_open";
const CATEGORY_MENU = "ticket_category";
const CLAIM_BUTTON = "ticket_claim";
const CLOSE_BUTTON = "ticket_close";
const REOPEN_BUTTON = "ticket_reopen";
const DELETE_BUTTON = "ticket_delete";
const LOG_REOPEN_BUTTON = "ticket_reopen_from_log";

// ==========================================
// HELPERS
// ==========================================

function getConfig() {
  if (
    !TICKET_CATEGORY_ID ||
    !TICKET_SUPPORT_ROLE_ID ||
    !TICKET_LOG_CHANNEL_ID
  ) {
    throw new Error(
      "TICKET_CATEGORY_ID, TICKET_SUPPORT_ROLE_ID, or TICKET_LOG_CHANNEL_ID is missing in .env",
    );
  }

  return {
    categoryId: TICKET_CATEGORY_ID,
    supportRoleId: TICKET_SUPPORT_ROLE_ID,
    logChannelId: TICKET_LOG_CHANNEL_ID,
  };
}

function getTicketInfo(topic: string | null) {
  return {
    ownerId: topic?.match(/ticket-owner:(\d+)/)?.[1],
    status:
      topic?.match(/ticket-status:(open|closed)/)?.[1] ?? "open",
    category:
      topic?.match(/ticket-category:([a-z]+)/)?.[1] ?? "general",
  };
}

function isTicketChannel(channel: { topic: string | null }) {
  return Boolean(channel.topic?.includes("ticket-owner:"));
}

function cleanUsername(username: string) {
  return (
    username
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "user"
  );
}

async function isStaff(
  interaction: ButtonInteraction | StringSelectMenuInteraction,
) {
  const config = getConfig();

  if (!interaction.guild) return false;

  const member = await interaction.guild.members.fetch(
    interaction.user.id,
  );

  return (
    member.roles.cache.has(config.supportRoleId) ||
    member.permissions.has(PermissionFlagsBits.ManageGuild)
  );
}

function getTicketButtons(closed = false) {
  if (closed) {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(REOPEN_BUTTON)
        .setLabel("Reopen")
        .setStyle(ButtonStyle.Success),

      new ButtonBuilder()
        .setCustomId(DELETE_BUTTON)
        .setLabel("Delete")
        .setStyle(ButtonStyle.Danger),
    );
  }

  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(CLAIM_BUTTON)
      .setLabel("Claim Ticket")
      .setStyle(ButtonStyle.Primary),

    new ButtonBuilder()
      .setCustomId(CLOSE_BUTTON)
      .setLabel("Close Ticket")
      .setStyle(ButtonStyle.Danger),
  );
}

function getLogReopenButton() {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(LOG_REOPEN_BUTTON)
      .setLabel("Reopen Ticket")
      .setStyle(ButtonStyle.Success),
  );
}

function getLogField(message: Message, fieldName: string) {
  return message.embeds[0]?.fields.find(
    (field) => field.name === fieldName,
  )?.value;
}

// ==========================================
// TICKET LOGS
// ==========================================

async function sendLog(
  interaction: Interaction,
  title: string,
  description: string,
  fields: { name: string; value: string; inline?: boolean }[] = [],
  components: ActionRowBuilder<ButtonBuilder>[] = [],
): Promise<Message | null> {
  try {
    const config = getConfig();

    const channel = await interaction.client.channels.fetch(
      config.logChannelId,
    );

    if (!channel || !channel.isTextBased() || !channel.isSendable()) {
      console.error("[TICKET LOG ERROR] Log channel is not sendable.");
      return null;
    }

    const embed = new EmbedBuilder()
      .setColor(0x3498db)
      .setTitle(title)
      .setDescription(description)
      .addFields(fields)
      .setTimestamp()
      .setFooter({ text: "ShiroBot Support System" });

    return await channel.send({
      embeds: [embed],
      components,
    });
  } catch (error) {
    console.error("[TICKET LOG ERROR]", error);
    return null;
  }
}

// ==========================================
// TICKET NUMBER
// ==========================================

async function getNextTicketNumber(
    interaction: StringSelectMenuInteraction,
  channels: Awaited<
    ReturnType<
      NonNullable<StringSelectMenuInteraction["guild"]>["channels"]["fetch"]
    >
  >,
) {
  let highestNumber = 0;

  for (const channel of channels.values()) {
    if (
      !channel ||
      channel.type !== ChannelType.GuildText ||
      !isTicketChannel(channel)
    ) {
      continue;
    }

    const match = channel.name.match(/ticket(\d+)-/);

    if (match) {
      highestNumber = Math.max(highestNumber, Number(match[1]));
    }
  }

  const config = getConfig();

  const logChannel = await interaction.client.channels.fetch(
    config.logChannelId,
  );

  if (logChannel && logChannel.isTextBased() && logChannel.isSendable()) {
    const messages = await logChannel.messages.fetch({ limit: 100 });

    for (const message of messages.values()) {
      const fieldNumber = getLogField(message, "Ticket Number");
      const descriptionNumber = message.embeds[0]?.description?.match(
        /Ticket Number:\s*#?(\d+)/i,
      )?.[1];

      const numberText = fieldNumber ?? descriptionNumber;

      if (numberText) {
        const match = numberText.match(/(\d+)/);

        if (match) {
          highestNumber = Math.max(
            highestNumber,
            Number(match[1]),
          );
        }
      }
    }
  }

  return highestNumber + 1;
}

// ==========================================
// CREATE TICKET CHANNEL
// ==========================================

async function createTicketChannel(
  interaction: Interaction,
  ownerId: string,
  categoryValue: string,
  ticketNumber: string,
  channelName: string,
) {
  const config = getConfig();

  if (!interaction.guild) {
    throw new Error("Server not found.");
  }

  const guild = interaction.guild;
  const botMember = await guild.members.fetchMe();

  const supportRole = await guild.roles.fetch(config.supportRoleId);

  if (!supportRole) {
    throw new Error("Configured support role was not found.");
  }

  const parent = await guild.channels.fetch(config.categoryId);

  if (!parent || parent.type !== ChannelType.GuildCategory) {
    throw new Error("OPENED TICKETS category was not found.");
  }

  return await guild.channels.create({
    name: channelName.slice(0, 100),
    type: ChannelType.GuildText,
    parent: config.categoryId,

    topic:
      `ticket-owner:${ownerId} ` +
      `ticket-status:open ` +
      `ticket-category:${categoryValue}`,

    permissionOverwrites: [
      {
        id: guild.id,
        deny: [PermissionFlagsBits.ViewChannel],
      },
      {
        id: ownerId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.EmbedLinks,
        ],
      },
      {
        id: config.supportRoleId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.EmbedLinks,
        ],
      },
      {
        id: botMember.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.EmbedLinks,
          PermissionFlagsBits.ManageChannels,
        ],
      },
    ],
  });
}

// ==========================================
// TICKET SETUP
// ==========================================

async function setupTicketPanel(
  interaction: ChatInputCommandInteraction,
) {
  try {
    getConfig();

    const channel = interaction.channel;

    if (!channel || channel.type !== ChannelType.GuildText) {
      await interaction.reply({
        content: "Please use this command in a server text channel.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const embed = new EmbedBuilder()
      .setColor(0x3498db)
      .setTitle("Support Center")
      .setDescription(
        "Need help? Open a ticket using the button below.\n\n" +
          "**General Support**\nFor general questions and assistance.\n\n" +
          "**Report**\nReport a user or an issue.\n\n" +
          "**Partnership**\nFor business inquiries.",
      )
      .setFooter({ text: "ShiroBot Support System" });

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(OPEN_BUTTON)
        .setLabel("Open a Ticket")
        .setStyle(ButtonStyle.Primary),
    );

    await channel.send({
      embeds: [embed],
      components: [row],
    });

    await interaction.reply({
      content: "Ticket panel created successfully.",
      flags: MessageFlags.Ephemeral,
    });
  } catch (error) {
    console.error("[TICKET SETUP ERROR]", error);

    if (!interaction.replied) {
      await interaction.reply({
        content: "Ticket setup failed. Check your configuration and permissions.",
        flags: MessageFlags.Ephemeral,
      });
    }
  }
}

// ==========================================
// OPEN TICKET MENU
// ==========================================

async function showCategoryMenu(interaction: ButtonInteraction) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(CATEGORY_MENU)
    .setPlaceholder("Choose a ticket category")
    .addOptions(
      categories.map(({ label, description, value }) => ({
        label,
        description,
        value,
      })),
    );

  const row = new ActionRowBuilder<StringSelectMenuBuilder>()
    .addComponents(menu);

  await interaction.reply({
    content: "Select your ticket category:",
    components: [row],
    flags: MessageFlags.Ephemeral,
  });
}

// ==========================================
// CREATE TICKET
// ==========================================

async function createTicket(
  interaction: StringSelectMenuInteraction,
  category: string,
) {
  await interaction.deferReply({
    flags: MessageFlags.Ephemeral,
  });

  try {
    const config = getConfig();
    const guild = interaction.guild;

    if (!guild) {
      await interaction.editReply("Server not found.");
      return;
    }

    const channels = await guild.channels.fetch();

    // Prevent multiple open tickets from the same user.
    for (const existingChannel of channels.values()) {
      if (
        !existingChannel ||
        existingChannel.type !== ChannelType.GuildText ||
        !isTicketChannel(existingChannel)
      ) {
        continue;
      }

      const info = getTicketInfo(existingChannel.topic);

      if (
        info.ownerId === interaction.user.id &&
        info.status === "open"
      ) {
        await interaction.editReply(
          `You already have an open ticket: ${existingChannel}`,
        );
        return;
      }
    }

    const selected = categories.find(
      (item) => item.value === category,
    );

    if (!selected) {
      await interaction.editReply("Invalid ticket category.");
      return;
    }

    const nextNumber = await getNextTicketNumber(
      interaction,
      channels,
    );

    const ticketNumber = String(nextNumber).padStart(2, "0");
    const username = cleanUsername(interaction.user.username);
    const channelName =
      `ticket${ticketNumber}-${selected.value}-${username}`;

    const ticketChannel = await createTicketChannel(
      interaction,
      interaction.user.id,
      selected.value,
      ticketNumber,
      channelName,
    );

    const embed = new EmbedBuilder()
      .setColor(0x3498db)
      .setTitle(`${selected.label} Ticket`)
      .setDescription(
        `Hello ${interaction.user}!\n\n` +
          `${selected.message}\n\n` +
          `**Ticket Number:** #${ticketNumber}\n` +
          `**Category:** ${selected.label}\n` +
          `**Ticket Owner:** ${interaction.user}`,
      )
      .setFooter({ text: "ShiroBot Support System" })
      .setTimestamp();

    await ticketChannel.send({
      content: `<@${interaction.user.id}> <@&${config.supportRoleId}>`,
      embeds: [embed],
      components: [getTicketButtons()],
      allowedMentions: {
        users: [interaction.user.id],
        roles: [config.supportRoleId],
      },
    });

    await interaction.editReply({
      content: `Your ticket has been created: ${ticketChannel}`,
    });

    await sendLog(
      interaction,
      "Ticket Created",
      `A new support ticket has been created.`,
      [
        { name: "Ticket Owner", value: interaction.user.id },
        { name: "Category", value: selected.label },
        { name: "Ticket Number", value: `#${ticketNumber}` },
        { name: "Channel Name", value: channelName },
      ],
    );
  } catch (error) {
    console.error("[CREATE TICKET ERROR]", error);

    await interaction.editReply(
      "Failed to create ticket. Check the bot permissions and terminal error.",
    );
  }
}

// ==========================================
// CLAIM TICKET
// ==========================================

async function claimTicket(interaction: ButtonInteraction) {
  if (!(await isStaff(interaction))) {
    await interaction.reply({
      content: "Only support staff can claim tickets.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const channel = interaction.channel;

  if (
    !channel ||
    channel.type !== ChannelType.GuildText ||
    !isTicketChannel(channel)
  ) {
    await interaction.reply({
      content: "This is not a ticket channel.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.reply({
    content: `This ticket has been claimed by ${interaction.user}.`,
  });

  await sendLog(
    interaction,
    "Ticket Claimed",
    `**Channel:** #${channel.name}\n**Claimed by:** ${interaction.user.tag}`,
  );
}

// ==========================================
// CLOSE TICKET
// SAVE LOG FIRST, THEN DELETE CHANNEL
// ==========================================

async function closeTicket(interaction: ButtonInteraction) {
  const channel = interaction.channel;

  if (
    !channel ||
    channel.type !== ChannelType.GuildText ||
    !isTicketChannel(channel)
  ) {
    await interaction.reply({
      content: "This is not a ticket channel.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const info = getTicketInfo(channel.topic);

  if (!info.ownerId) {
    await interaction.reply({
      content: "Ticket owner not found.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (info.status === "closed") {
    await interaction.reply({
      content: "This ticket is already closed.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const staff = await isStaff(interaction);

  if (!staff && info.ownerId !== interaction.user.id) {
    await interaction.reply({
      content: "Only the ticket owner or support staff can close this ticket.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({
    flags: MessageFlags.Ephemeral,
  });

  const ticketNumber =
    channel.name.match(/ticket(\d+)-/)?.[1] ?? "00";

  const category = categories.find(
    (item) => item.value === info.category,
  );

  // Save all required details in the log before deleting the channel.
  const logMessage = await sendLog(
    interaction,
    "Ticket Closed",
    `This ticket has been closed and its channel has been deleted.\n\n` +
      `**Closed by:** ${interaction.user.tag}`,
    [
      { name: "Ticket Owner", value: info.ownerId },
      { name: "Category", value: category?.label ?? info.category },
      { name: "Ticket Number", value: `#${ticketNumber}` },
      { name: "Channel Name", value: channel.name },
    ],
    [getLogReopenButton()],
  );

  // Do not delete the channel if the log could not be saved.
  if (!logMessage) {
    await interaction.editReply(
      "Could not save the ticket log. The channel was not deleted. Check the log channel permissions and configuration.",
    );
    return;
  }

  try {
    await channel.delete("Ticket closed. Saved in ticket logs.");

    await interaction.editReply(
      "Ticket closed successfully. The channel has been deleted and saved in the ticket logs.",
    );
  } catch (error) {
    console.error("[CLOSE TICKET DELETE ERROR]", error);

    await logMessage.edit({
      content: "Warning: The ticket channel could not be deleted.",
    });

    await interaction.editReply(
      "The ticket log was saved, but the channel could not be deleted. Check the bot's Manage Channels permission.",
    );
  }
}

// ==========================================
// REOPEN FROM TICKET LOG
// ==========================================

async function reopenTicketFromLog(
  interaction: ButtonInteraction,
) {
  if (!(await isStaff(interaction))) {
    await interaction.reply({
      content: "Only support staff can reopen tickets.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({
    flags: MessageFlags.Ephemeral,
  });

  try {
    const config = getConfig();
    const guild = interaction.guild;

    if (!guild) {
      await interaction.editReply("Server not found.");
      return;
    }

    const ownerId = getLogField(interaction.message, "Ticket Owner");
    const categoryValue = getLogField(interaction.message, "Category");
    const ticketNumberRaw = getLogField(
      interaction.message,
      "Ticket Number",
    );
    const originalChannelName = getLogField(
      interaction.message,
      "Channel Name",
    );

    if (
      !ownerId ||
      !categoryValue ||
      !ticketNumberRaw ||
      !originalChannelName
    ) {
      await interaction.editReply(
        "The saved ticket information is incomplete. This log cannot be reopened.",
      );
      return;
    }

    const selected = categories.find(
      (item) =>
        item.value === categoryValue ||
        item.label === categoryValue,
    );

    if (!selected) {
      await interaction.editReply(
        "The saved ticket category is invalid.",
      );
      return;
    }

    const ticketNumber =
      ticketNumberRaw.match(/\d+/)?.[0] ?? "00";

    // Prevent creating another active ticket for the same owner.
    const channels = await guild.channels.fetch();

    for (const existingChannel of channels.values()) {
      if (
        !existingChannel ||
        existingChannel.type !== ChannelType.GuildText ||
        !isTicketChannel(existingChannel)
      ) {
        continue;
      }

      const info = getTicketInfo(existingChannel.topic);

      if (info.ownerId === ownerId && info.status === "open") {
        await interaction.editReply(
          `This user already has an open ticket: ${existingChannel}`,
        );
        return;
      }
    }

    const ticketChannel = await createTicketChannel(
      interaction,
      ownerId,
      selected.value,
      ticketNumber,
      originalChannelName,
    );

    const embed = new EmbedBuilder()
      .setColor(0x2ecc71)
      .setTitle(`${selected.label} Ticket Reopened`)
      .setDescription(
        `This ticket has been reopened by ${interaction.user}.\n\n` +
          `**Ticket Number:** #${ticketNumber}\n` +
          `**Category:** ${selected.label}\n` +
          `**Ticket Owner:** <@${ownerId}>`,
      )
      .setFooter({ text: "ShiroBot Support System" })
      .setTimestamp();

    await ticketChannel.send({
      content: `<@${ownerId}> <@&${config.supportRoleId}>`,
      embeds: [embed],
      components: [getTicketButtons()],
      allowedMentions: {
        users: [ownerId],
        roles: [config.supportRoleId],
      },
    });

    // Remove the reopen button to prevent duplicate reopening.
    await interaction.message.edit({
      components: [],
    });

    await sendLog(
      interaction,
      "Ticket Reopened",
      `A previously closed ticket has been reopened.\n\n` +
        `**New Channel:** ${ticketChannel}\n` +
        `**Reopened by:** ${interaction.user.tag}`,
      [
        { name: "Ticket Owner", value: ownerId },
        { name: "Category", value: selected.label },
        { name: "Ticket Number", value: `#${ticketNumber}` },
        { name: "Channel Name", value: originalChannelName },
      ],
    );

    await interaction.editReply(
      `Ticket reopened successfully: ${ticketChannel}`,
    );
  } catch (error) {
    console.error("[REOPEN FROM LOG ERROR]", error);

    await interaction.editReply(
      "Failed to reopen ticket. Check the bot permissions and terminal error.",
    );
  }
}

// ==========================================
// LEGACY REOPEN TICKET
// For older closed tickets that still exist
// ==========================================

async function reopenTicket(interaction: ButtonInteraction) {
  if (!(await isStaff(interaction))) {
    await interaction.reply({
      content: "Only support staff can reopen tickets.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const channel = interaction.channel;

  if (
    !channel ||
    channel.type !== ChannelType.GuildText ||
    !isTicketChannel(channel)
  ) {
    await interaction.reply({
      content: "This is not a ticket channel.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const info = getTicketInfo(channel.topic);

  if (!info.ownerId || info.status === "open") {
    await interaction.reply({
      content: "This ticket cannot be reopened.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await channel.permissionOverwrites.edit(info.ownerId, {
    ViewChannel: true,
    SendMessages: true,
    ReadMessageHistory: true,
    AttachFiles: true,
    EmbedLinks: true,
  });

  await channel.setTopic(
    `ticket-owner:${info.ownerId} ` +
      `ticket-status:open ` +
      `ticket-category:${info.category}`,
  );

  await channel.setName(
    channel.name.replace(/^closed-/, "").slice(0, 100),
  );

  await interaction.reply({
    content: `Ticket reopened by ${interaction.user}.`,
  });

  await interaction.message.edit({
    components: [getTicketButtons()],
  });

  await sendLog(
    interaction,
    "Ticket Reopened",
    `**Channel:** ${channel}\n**Reopened by:** ${interaction.user.tag}`,
  );
}

// ==========================================
// DELETE TICKET
// Legacy delete button for older closed tickets
// ==========================================

async function deleteTicket(interaction: ButtonInteraction) {
  if (!(await isStaff(interaction))) {
    await interaction.reply({
      content: "Only support staff can delete tickets.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const channel = interaction.channel;

  if (
    !channel ||
    channel.type !== ChannelType.GuildText ||
    !isTicketChannel(channel)
  ) {
    await interaction.reply({
      content: "This is not a ticket channel.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const info = getTicketInfo(channel.topic);

  await interaction.reply({
    content: "Deleting this ticket...",
  });

  await sendLog(
    interaction,
    "Ticket Deleted",
    `**Channel:** #${channel.name}\n` +
      `**Owner:** <@${info.ownerId}>\n` +
      `**Deleted by:** ${interaction.user.tag}`,
  );

  await channel.delete("Ticket deleted by support staff.");
}

// ==========================================
// INTERACTION HANDLER
// ==========================================

export async function handleTicketInteraction(
  interaction: Interaction,
): Promise<boolean> {
  if (
    interaction.isChatInputCommand() &&
    interaction.commandName === "ticket-setup"
  ) {
    await setupTicketPanel(interaction);
    return true;
  }

  if (
    interaction.isButton() &&
    interaction.customId === OPEN_BUTTON
  ) {
    await showCategoryMenu(interaction);
    return true;
  }

  if (
    interaction.isStringSelectMenu() &&
    interaction.customId === CATEGORY_MENU
  ) {
    await createTicket(interaction, interaction.values[0]);
    return true;
  }

  if (
    interaction.isButton() &&
    interaction.customId === CLAIM_BUTTON
  ) {
    await claimTicket(interaction);
    return true;
  }

  if (
    interaction.isButton() &&
    interaction.customId === CLOSE_BUTTON
  ) {
    await closeTicket(interaction);
    return true;
  }

  if (
    interaction.isButton() &&
    interaction.customId === LOG_REOPEN_BUTTON
  ) {
    await reopenTicketFromLog(interaction);
    return true;
  }

  if (
    interaction.isButton() &&
    interaction.customId === REOPEN_BUTTON
  ) {
    await reopenTicket(interaction);
    return true;
  }

  if (
    interaction.isButton() &&
    interaction.customId === DELETE_BUTTON
  ) {
    await deleteTicket(interaction);
    return true;
  }

  return false;
}
