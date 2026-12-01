import 'dotenv/config';

export const env = {
  token: process.env.DISCORD_TOKEN ?? '',
  clientId: process.env.DISCORD_CLIENT_ID ?? '',
  devGuildId: process.env.DEV_GUILD_ID || undefined,
};

export function assertEnv() {
  if (!env.token || !env.clientId) {
    throw new Error('DISCORD_TOKEN und DISCORD_CLIENT_ID müssen in der .env gesetzt sein.');
  }
}
