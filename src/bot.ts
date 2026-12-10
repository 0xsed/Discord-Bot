
import "dotenv/config";

import {
  Client,
  Events,
  GatewayIntentBits,
  ActivityType,
  REST,
  Routes,
  SlashCommandBuilder,
} from "discord.js";

// ==========================================
// TICKET SYSTEM
// ==========================================

import {
  ticketSetupCommand,
  handleTicketInteraction,
} from "./features/ticket";

// ==========================================
// HONEYPOT
// ==========================================

import {
  honeypotCommand,
  handleHoneypotCommand,
  handleHoneypotMessage,
} from "./features/honeypot";

// ==========================================
// ANTI-LINK
// ==========================================

import {
  handleAntiLinkMessage,
} from "./features/antiLink";

// ==========================================
// GEMINI AI
// ==========================================

import {
  askCommand,
  handleAskCommand,
  handleAIMentionMessage,
  handleAutomaticServerAssistant,
  handleAIModerationMessage,
} from "./features/ai";

// ==========================================
// X NOTIFIER
// ==========================================

import {
  startXNotifier,
} from "./features/xNotifier";

// ==========================================
// ANTI-SPAM
// ==========================================

import { handleAntiSpamMessage } from "./features/antiSpam";


// ==========================================
// CONFIGURATION
// ==========================================

const token = process.env.DISCORD_TOKEN;
const guildId = process.env.GUILD_ID;

if (!token) {
  throw new Error("DISCORD_TOKEN is missing from .env");
}

if (!process.env.GEMINI_API_KEY) {
  throw new Error("GEMINI_API_KEY is missing from .env");
}

if (!guildId) {
  throw new Error("GUILD_ID is missing from .env");
}

// ==========================================
// DISCORD CLIENT
// ==========================================

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildPresences,
  ],
});

// ==========================================
// SLASH COMMANDS
// ==========================================

const commands = [
  new SlashCommandBuilder()
    .setName("ping")
    .setDescription("Check if PCDBot is online.")
    .toJSON(),

  honeypotCommand.toJSON(),

  askCommand.toJSON(),

  ticketSetupCommand.toJSON(),
];

// ==========================================
// BOT READY
// ==========================================

client.once(Events.ClientReady, async (readyClient) => {
  console.log("--------------------------------");
  console.log(`Bot: ${readyClient.user.tag}`);
  console.log(`ID: ${readyClient.user.id}`);
  console.log("Status: Online");
  console.log("Gemini AI: Enabled");
  console.log("Honeypot System: Enabled");
  console.log("Anti-Link System: Enabled");
  console.log("Ticket System: Enabled");
  console.log("X Notifier: Enabled");
  console.log(`Guild ID: ${guildId}`);
  console.log("--------------------------------");

  readyClient.user.setPresence({
    activities: [
      {
        name: "your server",
        state: "Lurking",
        type: ActivityType.Custom,
      },
    ],
    status: "online",
  });

  // ==========================================
  // START X NOTIFIER
  // ==========================================

  startXNotifier(readyClient);

  const rest = new REST({ version: "10" }).setToken(token);

  // ==========================================
  // REGISTER SLASH COMMANDS
  // ==========================================

  try {
    // Remove old global commands to prevent duplicates
    console.log("Removing old global commands...");

    await rest.put(
      Routes.applicationCommands(readyClient.user.id),
      {
        body: [],
      },
    );

    console.log("Old global commands removed.");

    // Register commands to selected server
    console.log("Registering guild slash commands...");

    console.log(
      "Commands:",
      commands.map((command) => command.name).join(", "),
    );

    await rest.put(
      Routes.applicationGuildCommands(
        readyClient.user.id,
        guildId,
      ),
      {
        body: commands,
      },
    );

    console.log("--------------------------------");
    console.log("Guild slash commands registered successfully!");
    console.log("--------------------------------");

  } catch (error) {
    console.error("Failed to register slash commands:", error);
  }
});

// ==========================================
// INTERACTION HANDLER
// ==========================================

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    // TICKET SYSTEM
    const ticketHandled = await handleTicketInteraction(interaction);

    if (ticketHandled) return;

    if (!interaction.isChatInputCommand()) return;

    // PING
    if (interaction.commandName === "ping") {
      await interaction.reply("Pong! PCDBot is working.");
      return;
    }

    // HONEYPOT
    if (interaction.commandName === "honeypot") {
      await handleHoneypotCommand(interaction);
      return;
    }

    // GEMINI AI
    if (interaction.commandName === "ask") {
      await handleAskCommand(interaction);
      return;
    }

  } catch (error) {
    console.error("[INTERACTION ERROR]", error);

    if (!interaction.isRepliable()) return;

    const response = {
      content: "Something went wrong while processing this interaction.",
      ephemeral: true,
    };

    if (interaction.replied || interaction.deferred) {
      await interaction.followUp(response).catch(console.error);
    } else {
      await interaction.reply(response).catch(console.error);
    }
  }
});

// ==========================================
// MESSAGE HANDLER
// ==========================================

client.on(Events.MessageCreate, async (message) => {
  try {
    // HONEYPOT
    await handleHoneypotMessage(message);

    // ANTI-LINK
    await handleAntiLinkMessage(message);

    // AI RULE MODERATION
    const violationDetected =
      await handleAIModerationMessage(message);

    if (violationDetected) return;

    // AI MENTION
    await handleAIMentionMessage(message);

    // AUTOMATIC SERVER ASSISTANT
    await handleAutomaticServerAssistant(message);

    // ANTI-SPAM
    await handleAntiSpamMessage(message);

  } catch (error) {
    console.error("[MESSAGE EVENT ERROR]", error);
  }
});

// ==========================================
// LOGIN
// ==========================================

client.login(token).catch((error) => {
  console.error("Failed to connect to Discord:", error);
  process.exitCode = 1;
});
