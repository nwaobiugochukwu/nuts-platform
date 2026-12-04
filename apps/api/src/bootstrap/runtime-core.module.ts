import { DynamicModule, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { validateEnv } from '../config/env.validation';
import { pinoLoggerConfig } from '../config/logger.config';

let cached: Promise<DynamicModule> | undefined;

/**
 * Configuration and logging, loaded once by every program that boots the whole application
 * (AppModule, EventsModule). Both are global.
 *
 * nestjs-pino creates one injectable logger token per class decorated with @InjectPinoLogger at the
 * moment LoggerModule.forRoot() runs, and only for classes that are already loaded. Calling it while
 * this file loads made the result depend on import order (the events program has no HTTP stack that
 * loads PrismaService first and crash-looped with "can't resolve PinoLogger:PrismaService"). So the
 * module is a promise that resolves after every file has been loaded; Nest awaits it while it scans
 * the graph. The promise is shared, so a process that combines the roots (AllModule) registers it
 * once and the env files are read once.
 */
@Module({})
export class RuntimeCoreModule {
  static forRoot(): Promise<DynamicModule> {
    cached ??= Promise.resolve().then(() => ({
      module: RuntimeCoreModule,
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          envFilePath: [
            `.env.${process.env.NODE_ENV}.local`,
            process.env.NODE_ENV !== 'test' ? '.env.local' : null,
            `.env.${process.env.NODE_ENV}`,
            '.env',
            `apps/api/.env.${process.env.NODE_ENV}.local`,
            `apps/api/.env.${process.env.NODE_ENV}`,
            'apps/api/.env',
          ].filter(Boolean) as string[],
          validate: validateEnv,
        }),
        LoggerModule.forRoot(pinoLoggerConfig()),
      ],
    }));
    return cached;
  }
}
