// Test helper (the name ends in "spec.ts" so the build excludes it; it has no ".spec." so Jest does
// not run it). It reads the @Module metadata of a root module WITHOUT booting anything, so a spec
// can assert which providers a process would load.
import 'reflect-metadata';
import type { DynamicModule, Type } from '@nestjs/common';

type ModuleRef =
  | Type<unknown>
  | DynamicModule
  | { forwardRef: () => Type<unknown> | DynamicModule }
  | null
  | undefined;

export interface ProviderEntry {
  /** The provider class (a `useClass` provider counts as that class). */
  cls: Type<unknown>;
  /** The module that provides it. */
  module: Type<unknown>;
}

export interface ModuleGraph {
  modules: Set<Type<unknown>>;
  providers: ProviderEntry[];
  controllers: ProviderEntry[];
}

const isDynamic = (ref: unknown): ref is DynamicModule =>
  typeof ref === 'object' && ref !== null && 'module' in ref;
const isForwardRef = (
  ref: unknown,
): ref is { forwardRef: () => Type<unknown> | DynamicModule } =>
  typeof ref === 'object' && ref !== null && 'forwardRef' in ref;

function providerClass(provider: unknown): Type<unknown> | null {
  if (typeof provider === 'function') return provider as Type<unknown>;
  if (typeof provider === 'object' && provider !== null) {
    const candidate = (provider as { useClass?: unknown }).useClass;
    if (typeof candidate === 'function') return candidate as Type<unknown>;
  }
  return null;
}

/** Walks `imports` (including dynamic modules and forwardRef) from the root and lists what it provides. */
export function walkModuleGraph(root: ModuleRef): ModuleGraph {
  const graph: ModuleGraph = {
    modules: new Set(),
    providers: [],
    controllers: [],
  };
  const seen = new Set<unknown>();

  const visit = (ref: ModuleRef): void => {
    if (!ref) return;
    if (ref instanceof Promise) return; // RuntimeCoreModule.forRoot(): config and logging, no consumers
    if (isForwardRef(ref)) return visit(ref.forwardRef());
    const dynamic = isDynamic(ref) ? ref : null;
    const moduleClass = (dynamic ? dynamic.module : ref) as Type<unknown>;
    // Two different dynamic registrations of one class are two module instances in Nest.
    const identity = dynamic ?? moduleClass;
    if (seen.has(identity)) return;
    seen.add(identity);
    graph.modules.add(moduleClass);

    const meta = (key: string): unknown[] => [
      ...((Reflect.getMetadata(key, moduleClass) as unknown[] | undefined) ??
        []),
      ...((dynamic?.[key as keyof DynamicModule] as unknown[] | undefined) ??
        []),
    ];
    // Nest merges a dynamic module's metadata into the static one by token, so a class listed in
    // both is one provider.
    const providers = new Set<Type<unknown>>();
    for (const provider of meta('providers')) {
      const cls = providerClass(provider);
      if (cls) providers.add(cls);
    }
    for (const cls of providers)
      graph.providers.push({ cls, module: moduleClass });
    for (const controller of new Set(meta('controllers'))) {
      graph.controllers.push({
        cls: controller as Type<unknown>,
        module: moduleClass,
      });
    }
    for (const imported of meta('imports')) visit(imported as ModuleRef);
  };

  visit(root);
  return graph;
}

/** How many modules provide each class name. */
export function providerCounts(graph: ModuleGraph): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { cls } of graph.providers) {
    counts.set(cls.name, (counts.get(cls.name) ?? 0) + 1);
  }
  return counts;
}

export const consumerNames = (graph: ModuleGraph): string[] =>
  [...new Set(graph.providers.map(({ cls }) => cls.name))]
    .filter((name) => name.endsWith('Consumer'))
    .sort();
