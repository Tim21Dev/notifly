import type { Command } from '../types';
import { antinuke } from './antinuke';
import { del } from './delete';
import { done } from './done';
import { remind } from './remind';
import { reminders } from './reminders';
import { settings } from './settings';
import { setup } from './setup';
import { snooze } from './snooze';
import { tasks } from './tasks';
import { team } from './team';
import { ticket } from './ticket';

export const commands: Command[] = [remind, reminders, tasks, done, del, snooze, settings, team, setup, ticket, antinuke];
export const commandMap = new Map(commands.map((c) => [c.data.name, c]));
