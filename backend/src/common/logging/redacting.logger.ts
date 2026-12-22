import { ConsoleLogger, LogLevel } from '@nestjs/common';
import { redact } from './redact';

/** Console logger that passes every message and argument through redact() first. */
export class RedactingLogger extends ConsoleLogger {
  private clean(args: unknown[]): unknown[] {
    return args.map((a) => (typeof a === 'string' ? redact(a) : a && typeof a === 'object' ? JSON.stringify(redact(a)) : a));
  }
  log(message: any, ...rest: any[]) { super.log(this.clean([message])[0], ...this.clean(rest)); }
  error(message: any, ...rest: any[]) { super.error(this.clean([message])[0], ...this.clean(rest)); }
  warn(message: any, ...rest: any[]) { super.warn(this.clean([message])[0], ...this.clean(rest)); }
  debug(message: any, ...rest: any[]) { super.debug(this.clean([message])[0], ...this.clean(rest)); }
  verbose(message: any, ...rest: any[]) { super.verbose(this.clean([message])[0], ...this.clean(rest)); }
  fatal(message: any, ...rest: any[]) { super.fatal(this.clean([message])[0], ...this.clean(rest)); }
}

export function logLevelsFor(level: 'error' | 'warn' | 'log' | 'debug' | 'verbose'): LogLevel[] {
  const all: LogLevel[] = ['fatal', 'error', 'warn', 'log', 'debug', 'verbose'];
  const order = { error: 1, warn: 2, log: 3, debug: 4, verbose: 5 } as const;
  return all.slice(0, order[level] + 1);
}
