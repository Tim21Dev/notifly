import type { UserSettings } from '@prisma/client';
import { prisma } from '../db';

export async function getUserSettings(userId: string): Promise<UserSettings> {
  return prisma.userSettings.upsert({ where: { userId }, create: { userId }, update: {} });
}

export async function getUserTz(userId: string): Promise<string> {
  return (await getUserSettings(userId)).timezone;
}
