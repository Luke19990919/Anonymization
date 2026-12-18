// vitest 用：'cloudflare:workers' 的最小替身（vitest.config.ts 的 alias）。只提供 Room 用到的 DurableObject 基底類別。
export class DurableObject<Env = unknown> {
  protected ctx: DurableObjectState;
  protected env: Env;
  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }
}
