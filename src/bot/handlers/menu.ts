import { Composer } from 'grammy';
import { BotContext } from '../../types/bot';

export function createMenuHandlers(): Composer<BotContext> {
  return new Composer<BotContext>();
}
