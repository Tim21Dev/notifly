import type { GuildConfig, Prisma } from '@prisma/client';
import { prisma } from '../db';

const cache = new Map<string, { at: number; cfg: GuildConfig }>();
const TTL = 30_000;

export async function getGuildConfig(guildId: string): Promise<GuildConfig> {
  const hit = cache.get(guildId);
  if (hit && Date.now() - hit.at < TTL) return hit.cfg;
  const cfg = await prisma.guildConfig.upsert({ where: { guildId }, create: { guildId }, update: {} });
  cache.set(guildId, { at: Date.now(), cfg });
  return cfg;
}

export async function updateGuildConfig(guildId: string, data: Prisma.GuildConfigUpdateInput): Promise<GuildConfig> {
  const cfg = await prisma.guildConfig.upsert({
    where: { guildId },
    create: { guildId, ...(data as Prisma.GuildConfigUncheckedCreateInput) },
    update: data,
  });
  cache.set(guildId, { at: Date.now(), cfg });
  return cfg;
}

export const invalidateGuildConfig = (guildId: string) => cache.delete(guildId);
