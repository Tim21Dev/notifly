import { GuildMember, PermissionFlagsBits } from 'discord.js';
import type { GuildConfig } from '@prisma/client';

/** Team-Manager: Server verwalten ODER konfigurierte Team-Rolle. */
export function isTeamManager(member: GuildMember, cfg: GuildConfig): boolean {
  return (
    member.permissions.has(PermissionFlagsBits.ManageGuild) ||
    (!!cfg.teamRoleId && member.roles.cache.has(cfg.teamRoleId))
  );
}
