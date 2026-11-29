/**
 * AI playlists on Android: the same Claude path as desktop (src/main/ai.ts), with the key kept in the app's private storage.
 * There is no local AI (Ollama) on a phone, so without a key the UI uses its plain "smart search" instead.
 */
import { nativeFetch } from './native'

const CLAUDE_MODEL = 'claude-sonnet-5-5'
const KEY = 'triad:ai-key'
const readKey = () => { try { return localStorage.getItem(KEY) || null } catch { return null } }
export const hasAiKey = () => !!readKey()
export function setAiKey(k: string) {
  const key = k.trim()
  try { if (key) localStorage.setItem(KEY, key); else localStorage.removeItem(KEY) } catch { throw new Error('Couldn’t save the key on this phone.') }
}
export type AiStatus = { provider: 'claude' | 'ollama' | 'none'; model?: string }
export const aiStatus = async (): Promise<AiStatus> => (hasAiKey() ? { provider: 'claude' } : { provider: 'none' })

export interface AiPlaylist { name: string; songs: { title: string; artist: string }[] }

const systemPrompt = (n: number, service: string) =>
  `You are a music curator building a playlist that will be searched for on ${service}. Reply with ONLY a JSON object, no other text: ` +
  `{"name": "a short playlist title (max 50 characters)", "songs": [{"title": "...", "artist": "..."}]}. ` +
  `Give exactly ${n} real, existing songs that fit the user's description, with the real title and main artist of each. ` +
  `Vary the artists, no duplicates, prefer the original recordings unless the user asks for covers or remixes.`

async function askClaude(key: string, system: string, prompt: string): Promise<string> {
  let res: Response
  try {
    res = await nativeFetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: CLAUDE_MODEL, max_tokens: 3000, system, messages: [{ role: 'user', content: prompt }] })
    })
  } catch { throw new Error('Couldn’t reach Anthropic. Check your internet connection.') }
  const body: any = await res.json().catch(() => null)
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new Error('Anthropic rejected that API key. Check it in Settings → AI playlists.')
    if (res.status === 429) throw new Error('Anthropic says you’re sending too many requests, or the account is out of credit.')
    throw new Error(`Anthropic error: ${body?.error?.message ?? res.status}`)
  }
  return (body?.content ?? []).map((c: any) => (c?.type === 'text' ? c.text : '')).join('')
}

function parsePlan(text: string, n: number, fallbackName: string): AiPlaylist {
  let parsed: any
  const obj = text.match(/\{[\s\S]*\}/), arr = text.match(/\[[\s\S]*\]/)
  try { parsed = JSON.parse(obj ? obj[0] : text) } catch {
    try { parsed = JSON.parse(arr ? arr[0] : text) } catch { throw new Error('The AI answered in a format Triad couldn’t read.') }
  }
  const list: any[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.songs) ? parsed.songs : []
  const seen = new Set<string>()
  const songs = list
    .map((s) => ({ title: String(s?.title ?? s?.song ?? '').slice(0, 150).trim(), artist: String(s?.artist ?? '').slice(0, 150).trim() }))
    .filter((s) => s.title && !seen.has((s.title + '|' + s.artist).toLowerCase()) && !!seen.add((s.title + '|' + s.artist).toLowerCase()))
  if (!songs.length) throw new Error('The AI didn’t suggest any songs.')
  return { name: String(parsed?.name ?? '').slice(0, 100).trim() || fallbackName.slice(0, 50), songs: songs.slice(0, n) }
}

export async function suggestPlaylist(prompt: string, count: number): Promise<AiPlaylist> {
  const n = Math.max(5, Math.min(50, Math.round(count) || 20))
  const key = readKey()
  if (!key) throw new Error('NO_AI')
  return parsePlan(await askClaude(key, systemPrompt(n, 'YouTube Music'), prompt), n, prompt)
}
