import { REST, Routes } from 'discord.js';
import { commands } from './commands';
import { assertEnv, env } from './env';

assertEnv();
const body = commands.map((c) => c.data.toJSON());
const rest = new REST().setToken(env.token);

(async () => {
  const route = env.devGuildId
    ? Routes.applicationGuildCommands(env.clientId, env.devGuildId)
    : Routes.applicationCommands(env.clientId);
  await rest.put(route, { body });
  console.log(`✅ ${body.length} Commands registriert (${env.devGuildId ? 'Server ' + env.devGuildId : 'global'}).`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
