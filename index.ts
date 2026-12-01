import { Client, GatewayIntentBits, Partials } from 'discord.js';
import { assertEnv, env } from './env';
import { registerEvents } from './events';

assertEnv();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds, // Channel-/Rollen-Events, Interaktionen
    GatewayIntentBits.GuildMembers, // Mitglieder für Anti-Nuke/Tickets (privilegiert!)
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent, // Zusagenerkennung (privilegiert!)
    GatewayIntentBits.GuildModeration, // Audit-Log-Events für Anti-Nuke
  ],
  partials: [Partials.Channel],
});

registerEvents(client);

process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));
client.login(env.token);
