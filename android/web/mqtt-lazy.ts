/**
 * Listening parties use the `mqtt` package. On Android it's loaded only when a party starts (a separate file), so a problem
 * in it can only break parties, never the app's start. This stand-in looks like an mqtt client to src/main/party.ts
 * straight away and hands everything to the real client once it's loaded.
 */
type Fn = (...args: any[]) => void
interface Real { on(ev: string, fn: Fn): unknown; once(ev: string, fn: Fn): unknown; subscribe(t: string): unknown; publish(t: string, m: string, o?: unknown): unknown; end(force?: boolean): unknown }

export type MqttClient = ReturnType<typeof connect>

export function connect(url: string, opts: Record<string, unknown>) {
  const early: { ev: string; fn: Fn; once: boolean }[] = []
  const pending: ((c: Real) => void)[] = []
  let real: Real | null = null
  let ended = false
  let failed: Error | null = null

  const client = {
    on(ev: string, fn: Fn) { if (real) real.on(ev, fn); else early.push({ ev, fn, once: false }); return client },
    once(ev: string, fn: Fn) {
      if (real) real.once(ev, fn)
      else if (failed && ev === 'error') setTimeout(() => fn(failed), 0)
      else early.push({ ev, fn, once: true })
      return client
    },
    subscribe(topic: string) { if (real) real.subscribe(topic); else pending.push((c) => c.subscribe(topic)); return client },
    publish(topic: string, message: string, o?: unknown) { if (real) real.publish(topic, message, o); else pending.push((c) => c.publish(topic, message, o)); return client },
    end(force?: boolean) { ended = true; if (real) real.end(force); return client }
  }

  import('mqtt').then((m: any) => {
    const make = m.connect ?? m.default?.connect
    if (typeof make !== 'function') throw new Error('mqtt failed to load')
    if (ended) return
    const c = make(url, opts) as Real
    for (const h of early) (h.once ? c.once(h.ev, h.fn) : c.on(h.ev, h.fn))
    real = c
    for (const p of pending.splice(0)) p(c)
  }).catch((e: unknown) => {
    failed = e instanceof Error ? e : new Error(String(e))
    for (const h of early.filter((x) => x.ev === 'error')) { try { h.fn(failed) } catch { /* ignore */ } }
  })
  return client
}
