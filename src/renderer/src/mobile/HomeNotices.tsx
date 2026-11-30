import { useEffect, useState, type ReactNode } from 'react'
import { BatteryCharging, Download, X } from 'lucide-react'
import type { UpdateStatus } from '@shared/types'
import { fixBattery, useBatteryOk } from '@/lib/android'

/** Cards at the top of Home: "let Triad run in the background" (until done or dismissed) and "a new version is ready". */
const KEY = 'triad:battery-dismissed'
export function HomeNotices() {
  const batteryOk = useBatteryOk()
  const [dismissed, setDismissed] = useState(() => { try { return localStorage.getItem(KEY) === '1' } catch { return false } })
  const [upd, setUpd] = useState<UpdateStatus | null>(null)
  useEffect(() => { window.ytm.updateStatus().then(setUpd).catch(() => {}); return window.ytm.onUpdateStatus(setUpd) }, [])
  const showUpdate = upd && (upd.state === 'ready' || upd.state === 'downloading') && upd.version
  const showBattery = !batteryOk && !dismissed
  if (!showUpdate && !showBattery) return null
  return (
    <div className="mb-6 space-y-3">
      {showUpdate && (
        <Card icon={<Download size={20} />} title={`Triad ${upd.version} is here`}
          text={upd.state === 'downloading' ? `Downloading… ${upd.percent ?? 0}%` : upd.message ?? 'Tap Install to update. Your music and settings stay.'}
          action={upd.state === 'downloading' ? null : <button onClick={() => window.ytm.updateInstall()} className="tap h-9 shrink-0 rounded-full bg-white px-4 text-[14px] font-bold text-black">Install</button>} />
      )}
      {showBattery && (
        <Card icon={<BatteryCharging size={20} />} title="Keep the music playing"
          text="Let Triad run in the background so your phone’s battery saver doesn’t stop it."
          action={<button onClick={fixBattery} className="tap h-9 shrink-0 rounded-full bg-white px-4 text-[14px] font-bold text-black">Allow</button>}
          onClose={() => { setDismissed(true); try { localStorage.setItem(KEY, '1') } catch { /* ignore */ } }} />
      )}
    </div>
  )
}

function Card({ icon, title, text, action, onClose }: { icon: ReactNode; title: string; text: string; action: ReactNode; onClose?: () => void }) {
  return (
    <div className="notice-card pg-tab relative flex items-center gap-3 rounded-[20px] p-4 pr-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white/10 text-white">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold leading-tight">{title}</span>
        <span className="mt-0.5 block text-[13px] leading-snug text-white/60">{text}</span>
      </span>
      {action}
      {onClose && <button aria-label="Dismiss" onClick={onClose} className="tap grid size-8 shrink-0 place-items-center rounded-full text-white/45"><X size={16} /></button>}
    </div>
  )
}
